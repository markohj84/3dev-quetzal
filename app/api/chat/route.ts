import { NextResponse, after } from 'next/server';
import { getAssistantOrNull, type Assistant } from '../../assistant';
import { createWebAdapter } from '../../../core/channels/web';
import type { InboundMessage } from '../../../core/channels/types';
import { createSessionStore, createRateLimiter, withTurn } from '../../../core/store/session-store';
import { createConversationLog, createLeadStore, createFollowUpStore, createUsageLog } from '../../../core/store/db';
import { createLeadNotifier } from '../../../core/notify';
import { leadPhone } from '../../../core/followup';
import { panelUrl } from '../../panel/links';
import { reportFailure } from '../../failure';

const adapter = createWebAdapter();
// Keyed by IP, not sessionId: the widget mints a fresh sessionId per page load,
// so a session-scoped limit costs an attacker nothing to bypass.
const rateLimiter = createRateLimiter(20, 60);

export async function POST(request: Request) {
  const assistant = await getAssistantOrNull();
  if (!assistant) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const { config } = assistant;

  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
  if (!(await rateLimiter.check(`${config.id}:${ip}`))) {
    return NextResponse.json({ error: 'too many requests' }, { status: 429 });
  }

  const inbound = adapter.parse(await request.json().catch(() => null));
  if (!inbound) {
    return NextResponse.json({ error: 'invalid payload' }, { status: 400 });
  }

  // One conversation, one reply at a time: a second message waits for the first to be answered.
  return withTurn(config.id, inbound.contactId, () => answer(assistant, inbound));
}

async function answer(assistant: Assistant, inbound: InboundMessage) {
  const { engine, config, secrets } = assistant;
  const sessions = createSessionStore(config.id);
  const state = (await sessions.get(inbound.contactId)) ?? { history: [], hasOffered: false };

  try {
    const result = await engine.respond(state, inbound.text, adapter);
    await sessions.set(inbound.contactId, result.state);
    // Tokens are bookkeeping, not the reply: a database hiccup costs a log line.
    await createUsageLog(config.id)
      .record(inbound.contactId, result.usage)
      .catch((error) => console.error(`[${config.id}] usage log failed`, error));
    // The log is a record, not the reply: a database hiccup must not cost the person their answer.
    await createConversationLog(config.id)
      .append({
        channel: 'web',
        contactId: inbound.contactId,
        userText: inbound.text,
        assistantText: result.reply.text,
        at: new Date(),
      })
      .catch((error) => console.error(`[${config.id}] conversation log failed`, error));

    if (!state.hasOffered && result.state.hasOffered) {
      after(() => createLeadNotifier(config.notify, secrets).notify({
        channel: 'web',
        contactId: inbound.contactId,
        transcript: result.state.history,
        panelUrl: panelUrl(config, inbound.contactId),
      }));
    }

    if (result.capturedLead) {
      // The alert below carries the same data: a failed save must not also lose it.
      await createLeadStore(config.id)
        .save({
          ...result.capturedLead,
          channel: 'web',
          contactId: inbound.contactId,
          at: new Date().toISOString(),
        })
        .catch((error) => console.error(`[${config.id}] lead save failed`, error));
      after(() => createLeadNotifier(config.notify, secrets).notify({
        channel: 'web',
        contactId: inbound.contactId,
        transcript: result.state.history,
        panelUrl: panelUrl(config, inbound.contactId),
        captured: result.capturedLead,
      }));
    }

    if (result.booked) {
      // Booked people need no follow-up nudge.
      const phone = leadPhone(
        { nombre: '', contacto: result.booked.telefono ?? '', channel: 'web', contactId: inbound.contactId, at: '' },
        config.followUp?.countryCode,
      );
      // The meeting exists either way; worst case is one extra nudge, never a lost alert.
      if (phone) {
        await createFollowUpStore(config.id)
          .mark(phone, 'booked')
          .catch((error) => console.error(`[${config.id}] follow-up mark failed`, error));
      }
      after(() => createLeadNotifier(config.notify, secrets).notify({
        channel: 'web',
        contactId: inbound.contactId,
        transcript: result.state.history,
        panelUrl: panelUrl(config, inbound.contactId),
        booking: result.booked,
      }));
    }

    return NextResponse.json({
      text: result.reply.text,
      // Openers are painted by the widget on load; the model may add its own
      // quick replies (e.g. the web packages) via the chips marker.
      chips: result.reply.chips ?? [],
    });
  } catch (error) {
    console.error(`[${config.id}] chat failed`, error);
    // What the person asked still happened: it stays in the log, and someone is told.
    await createConversationLog(config.id)
      .appendInbound({ channel: 'web', contactId: inbound.contactId, userText: inbound.text, at: new Date() })
      .catch((logError) => console.error(`[${config.id}] conversation log failed`, logError));
    await reportFailure(
      assistant,
      { channel: 'web', contactId: inbound.contactId, transcript: state.history, panelUrl: panelUrl(config, inbound.contactId) },
      inbound.text,
      error,
    );
    return NextResponse.json({ error: 'assistant unavailable' }, { status: 502 });
  }
}
