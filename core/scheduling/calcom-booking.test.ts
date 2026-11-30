import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCalcomScheduler } from './calcom.ts';

if (import.meta.url === `file://${process.argv[1]}`) {
  test('solo reserva una fecha local completa, futura y disponible', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-30T13:00:00Z') });
    const past = '2026-12-29T16:00:00Z';
    // 02:00 UTC on January 1 is still 20:00 on December 31 in Puebla.
    const offered = '2027-01-01T02:00:00Z';
    const posted: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      if (new URL(url).pathname === '/v2/slots') {
        return Response.json({ data: { slots: [{ start: past }, { start: offered }] } });
      }
      assert.equal(new URL(url).pathname, '/v2/bookings');
      assert.equal(init.method, 'POST');
      posted.push(JSON.parse(String(init.body)).start);
      return Response.json({ status: 'success' });
    });

    const scheduler = createCalcomScheduler('https://example.invalid/agenda', {
      apiKey: 'fixture', eventTypeId: 1, timeZone: 'America/Mexico_City', locale: 'es-MX',
    });
    const attendee = { nombre: 'Prueba', email: 'prueba@example.invalid' };
    const requested = { year: 2026, month: 12, day: 31, time: '20:00' };
    for (const invalid of [
      { ...requested, year: 2025 },
      { ...requested, year: 2027 },
      { ...requested, year: undefined },
      { ...requested, month: 2, day: 31 },
      { ...requested, day: 29, time: '10:00' },
    ]) {
      assert.deepEqual(await scheduler.book!(invalid, attendee), { booked: false, reason: 'taken' });
    }
    assert.deepEqual(posted, []);
    const slots = await scheduler.availability!();
    assert.equal(slots.length, 1);
    assert.match(slots[0], /2026/);
    const confirmation = await scheduler.book!(requested, attendee);
    assert.ok(confirmation.booked);
    assert.match(confirmation.label, /2026/);
    assert.deepEqual(posted, [new Date(offered).toISOString()]);
  });
}
