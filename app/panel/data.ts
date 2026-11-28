import type { SupabaseClient } from '@supabase/supabase-js';
import { getAssistantOr404 } from '../assistant';
import { selectAll } from '../../core/store/db';
import { metaPhone } from '../../core/followup';
import { isTaken, type Handoff } from '../../core/handoff';
import { contactPhone, literalRegex, matchesQuery, phoneDigits, postgrestIn, summarizeConversations, type ContactLite, type LeadLite, type MessageLite } from './shape';
import type { UpcomingBooking } from '../../core/scheduling/types';

const PAGE_SIZE = 50;
/** Eval runs write to the same database; the report hides them, so does the panel. */
const EVAL = 'eval%';

/**
 * Every loader checks access itself, before anything else runs: the layout's
 * check is skipped when Next renders only the page segment, and Cal.com is
 * called with the client's key, which RLS can't guard.
 */
export async function requireAccess(sb: SupabaseClient, clientId: string): Promise<void> {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) throw new Error('panel: no session');
  const { data, error } = await sb.from('dashboard_users').select('client_id').eq('client_id', clientId).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('panel: no access to this client');
}

export interface Period { days: 7 | 30 | 90; since: Date }
export const periodOf = (days: 7 | 30 | 90): Period => ({ days, since: new Date(Date.now() - days * 864e5) });

/** Null when the calendar can't say: the screen shows "—" instead of a wrong zero. */
async function bookedPhones(since: Date): Promise<Set<string> | null> {
  const { scheduler } = await getAssistantOr404();
  if (!scheduler.bookedPhones) return null;
  try {
    return new Set((await scheduler.bookedPhones(since)).map(metaPhone));
  } catch (error) {
    console.error('panel: could not read bookings', error);
    return null;
  }
}

async function messagesSince(sb: SupabaseClient, clientId: string, since: Date): Promise<MessageLite[]> {
  return selectAll<MessageLite>((from, to) =>
    sb.from('messages').select('contact_id, role, content, at').eq('client_id', clientId).not('contact_id', 'like', EVAL)
      .gte('at', since.toISOString()).order('at').order('id').range(from, to),
  );
}

// ponytail: every lead of the client in memory; fine for hundreds, paginate when a client has thousands.
async function leadsByContact(sb: SupabaseClient, clientId: string): Promise<Map<string, LeadLite>> {
  const rows = await selectAll<LeadLite>((from, to) =>
    sb.from('leads').select('contact_id, channel, nombre, contacto, necesidad, at').eq('client_id', clientId).not('contact_id', 'like', EVAL).order('at').order('id').range(from, to),
  );
  return new Map(rows.map((l) => [l.contact_id, l]));
}

async function contactsSeenSince(sb: SupabaseClient, clientId: string, since: Date): Promise<Map<string, ContactLite>> {
  const rows = await selectAll<ContactLite>((from, to) =>
    sb.from('contacts').select('contact_id, channel, name, interest, left_contact').eq('client_id', clientId).not('contact_id', 'like', EVAL)
      .gte('last_seen_at', since.toISOString()).order('contact_id').range(from, to),
  );
  return new Map(rows.map((c) => [c.contact_id, c]));
}

export async function loadSummary(sb: SupabaseClient, period: Period) {
  const { config } = await getAssistantOr404();
  await requireAccess(sb, config.id);
  const [messages, leads, booked] = await Promise.all([
    messagesSince(sb, config.id, period.since),
    leadsByContact(sb, config.id),
    bookedPhones(period.since),
  ]);
  const userMessages = messages.filter((m) => m.role === 'user');
  const periodLeads = [...leads.values()].filter((l) => new Date(l.at) >= period.since).sort((a, b) => b.at.localeCompare(a.at));
  return {
    people: new Set(userMessages.map((m) => m.contact_id)).size,
    messages: userMessages.length,
    leads: periodLeads.length,
    booked: booked ? booked.size : null,
    recentLeads: periodLeads.slice(0, 5),
  };
}

/** Above this the search page says to narrow it: it's a list to scan, not a report. */
const SEARCH_LIMIT = 100;
/** Message rows read per search; hitting it means older matches may be missing. */
const MESSAGE_SCAN = 1000;
/** Ids per `in` filter: a web id can be 100 characters that URL-encode three times over. */
const IN_CHUNK = 25;
const YEAR = 365 * 864e5;

/**
 * Who matches the search, most recent message first. One filter per field,
 * never an `.or()` built from the text: a comma or a parenthesis in the search
 * would rewrite the filter.
 */
async function matchingContactIds(sb: SupabaseClient, clientId: string, q: string): Promise<{ ids: string[]; truncated: boolean }> {
  const ids = async (table: string, column: string, pattern: string, recentFirst = false) => {
    let query = sb.from(table).select('contact_id').eq('client_id', clientId).not('contact_id', 'like', EVAL).filter(column, 'imatch', pattern);
    if (recentFirst) query = query.order('at', { ascending: false }).limit(MESSAGE_SCAN);
    const { data, error } = await query;
    if (error) throw error;
    return (data as { contact_id: string }[]).map((r) => r.contact_id);
  };
  const pattern = literalRegex(q);
  const digits = phoneDigits(q);
  const [messageIds, ...rest] = await Promise.all([
    ids('messages', 'content', pattern, true),
    ids('contacts', 'name', pattern),
    ids('contacts', 'contact_id', pattern),
    ids('leads', 'nombre', pattern),
    ids('leads', 'contacto', pattern),
    digits ? ids('contacts', 'contact_id', literalRegex(digits)) : Promise.resolve([]),
  ]);
  const found = new Set([...messageIds, ...rest.flat()]);
  return { ids: [...found].slice(0, SEARCH_LIMIT), truncated: found.size > SEARCH_LIMIT || messageIds.length === MESSAGE_SCAN };
}

async function inChunks<T>(ids: string[], load: (list: string) => Promise<T[]>): Promise<T[]> {
  const chunks = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) chunks.push(load(postgrestIn(ids.slice(i, i + IN_CHUNK))));
  return (await Promise.all(chunks)).flat();
}

async function messagesOf(sb: SupabaseClient, clientId: string, ids: string[]): Promise<MessageLite[]> {
  const rows = await inChunks(ids, (list) => selectAll<MessageLite & { id: number }>((from, to) =>
    sb.from('messages').select('id, contact_id, role, content, at').eq('client_id', clientId).filter('contact_id', 'in', list)
      .order('at').order('id').range(from, to),
  ));
  return rows.sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
}

async function contactsOf(sb: SupabaseClient, clientId: string, ids: string[]): Promise<Map<string, ContactLite>> {
  const rows = await inChunks(ids, async (list) => {
    const { data, error } = await sb.from('contacts').select('contact_id, channel, name, interest, left_contact').eq('client_id', clientId).filter('contact_id', 'in', list);
    if (error) throw error;
    return data as ContactLite[];
  });
  return new Map(rows.map((c) => [c.contact_id, c]));
}

/** With `q`, the period is set aside: the search is how you find a conversation older than it. */
export async function loadConversations(sb: SupabaseClient, period: Period, channel: string | undefined, page: number, q?: string) {
  const { config } = await getAssistantOr404();
  await requireAccess(sb, config.id);
  const match = q ? await matchingContactIds(sb, config.id, q) : null;
  if (match && !match.ids.length) return { rows: [], hasMore: false, taken: new Set<string>(), truncated: false };
  const [messages, contacts, leads, booked, handoffRows] = await Promise.all([
    match ? messagesOf(sb, config.id, match.ids) : messagesSince(sb, config.id, period.since),
    match ? contactsOf(sb, config.id, match.ids) : contactsSeenSince(sb, config.id, period.since),
    leadsByContact(sb, config.id),
    bookedPhones(match ? new Date(Date.now() - YEAR) : period.since),
    sb.from('handoffs').select('*').eq('client_id', config.id),
  ]);
  const now = new Date();
  const taken = new Set(((handoffRows.data ?? []) as Handoff[]).filter((h) => isTaken(h, now)).map((h) => h.contact_id));
  // ponytail: grouped in memory from the period's messages; move to a SQL view when a client passes ~50k messages per 90 days.
  const all = summarizeConversations(messages, contacts, leads, booked, config.followUp?.countryCode)
    .filter((row) => !channel || row.channel === channel);
  const start = (page - 1) * PAGE_SIZE;
  return { rows: all.slice(start, start + PAGE_SIZE), hasMore: all.length > start + PAGE_SIZE, taken, truncated: !!match?.truncated };
}

export async function loadConversation(sb: SupabaseClient, contactId: string) {
  const { config } = await getAssistantOr404();
  await requireAccess(sb, config.id);
  const [{ data: contact }, { data: lead }, messages, { data: handoff }] = await Promise.all([
    sb.from('contacts').select('contact_id, channel, name, interest, left_contact').eq('client_id', config.id).eq('contact_id', contactId).maybeSingle(),
    sb.from('leads').select('contact_id, channel, nombre, contacto, necesidad, at').eq('client_id', config.id).eq('contact_id', contactId)
      .order('at', { ascending: false }).limit(1).maybeSingle(),
    selectAll<MessageLite>((from, to) =>
      sb.from('messages').select('contact_id, role, content, at').eq('client_id', config.id).eq('contact_id', contactId)
        .order('at').order('id').range(from, to),
    ),
    sb.from('handoffs').select('*').eq('client_id', config.id).eq('contact_id', contactId).maybeSingle(),
  ]);
  if (!contact && !messages.length) return null;
  const lastUserAt = [...messages].reverse().find((m) => m.role === 'user')?.at ?? null;
  return {
    contact: (contact as ContactLite | null) ?? undefined,
    lead: (lead as LeadLite | null) ?? undefined,
    messages,
    handoff: (handoff as Handoff | null) ?? null,
    lastUserAt,
  };
}

/** "222 555 0101" finds a lead whose contact was stored as +52 222 555 0101 or 2225550101. */
function matchesDigits(q: string, contacto: string): boolean {
  const digits = phoneDigits(q);
  return !!digits && contacto.replace(/\D/g, '').includes(digits);
}

export async function loadLeads(sb: SupabaseClient, period: Period, q?: string) {
  const { config } = await getAssistantOr404();
  await requireAccess(sb, config.id);
  return [...(await leadsByContact(sb, config.id)).values()]
    .filter((l) => (q ? matchesQuery(q, l.nombre, l.contacto, l.necesidad) || matchesDigits(q, l.contacto) : new Date(l.at) >= period.since))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export type ListedBooking = UpcomingBooking & { contactId?: string };
export type UpcomingView =
  | { state: 'unsupported'; dashboardUrl?: string; bookingUrl: string }
  | { state: 'error'; dashboardUrl?: string }
  | { state: 'ok'; dashboardUrl?: string; bookings: ListedBooking[] };

/** Bookings ahead from the calendar, each tied to its conversation when the phone or email matches one. */
export async function loadUpcoming(sb: SupabaseClient): Promise<UpcomingView> {
  const { config, scheduler } = await getAssistantOr404();
  await requireAccess(sb, config.id);
  const dashboardUrl = scheduler.dashboardUrl;
  if (!scheduler.upcoming) return { state: 'unsupported', dashboardUrl, bookingUrl: scheduler.bookingUrl() };
  let bookings: UpcomingBooking[];
  try {
    bookings = await scheduler.upcoming();
  } catch (error) {
    console.error('panel: could not read upcoming bookings', error);
    return { state: 'error', dashboardUrl };
  }
  const [leads, contacts] = await Promise.all([
    leadsByContact(sb, config.id),
    contactsSeenSince(sb, config.id, new Date(Date.now() - 90 * 864e5)),
  ]);
  const cc = config.followUp?.countryCode;
  const byKey = new Map<string, string>();
  for (const [id, lead] of leads) {
    const phone = contactPhone(id, lead.channel, lead, cc);
    if (phone) byKey.set(phone, id);
    if (lead.contacto.includes('@')) byKey.set(lead.contacto.trim().toLowerCase(), id);
  }
  // A WhatsApp number beats a lead's typed phone: it is the conversation that holds the thread.
  for (const [id, c] of contacts) {
    const phone = contactPhone(id, c.channel, leads.get(id), cc);
    if (phone) byKey.set(phone, id);
  }
  return {
    state: 'ok',
    dashboardUrl,
    bookings: bookings.map((b) => {
      const contactId = (b.phone && byKey.get(metaPhone(b.phone))) || (b.email && byKey.get(b.email.toLowerCase())) || undefined;
      return contactId ? { ...b, contactId } : b;
    }),
  };
}
