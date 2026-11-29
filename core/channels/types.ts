/**
 * Channel adapters translate a transport into the one shape the engine
 * understands, and translate the engine's reply back out.
 *
 * The engine must never learn which channel it is serving. Anything
 * channel-specific — message length ceilings, markup dialect — is
 * handled here.
 */

/** What the person typed into the booking form. */
export interface BookingForm {
  nombre: string;
  /** Digits only. */
  whatsapp: string;
  email?: string;
}

export interface InboundMessage {
  /** Stable identifier for the person across turns on this channel. */
  contactId: string;
  text: string;
  receivedAt: Date;
  /** The name the platform shows for this person, if any. Self-chosen:
   * it can be a nickname, an emoji or a business name. */
  displayName?: string;
  /** The platform's own id for this message, when it gives one: what tells
   * a second delivery of the same message from a new one. */
  id?: string;
  /** Set when this turn is the booking form, not typed text. */
  form?: BookingForm;
}

export interface OutboundMessage {
  text: string;
  /** Quick replies. Adapters degrade these to whatever the channel allows. */
  chips?: string[];
  /** Show the booking form under this reply (only on channels that have one). */
  form?: boolean;
}

export interface ChannelCapabilities {
  /** Max characters per message before the adapter must split. */
  maxLength: number;
  /** How many quick-reply options the channel renders. Zero disables chips. */
  maxChips: number;
  markup: 'html' | 'whatsapp' | 'plain';
  /** True when contactId names the same person across conversations (a
   * phone number), false when it is minted per visit. Remembering a contact
   * only makes sense on the first kind. */
  stableContactId: boolean;
  /** True when the channel shows the booking form the model asks for with [[form]]. */
  bookingForm?: boolean;
}

export interface ChannelAdapter {
  readonly name: string;
  readonly capabilities: ChannelCapabilities;

  /** Normalise a raw platform payload into an inbound message. */
  parse(payload: unknown): InboundMessage | null;

  /** Render an engine reply into the platform's own format and deliver it. */
  deliver(to: string, message: OutboundMessage): Promise<void>;
}
