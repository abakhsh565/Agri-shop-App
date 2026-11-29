/**
 * farmerInviteCopy — the invitation and the shop code are two doors, and the copy must say so.
 *
 * WHY A GUARD. The profile's *Invite to farmer app* sheet shows a 64-character per-farmer
 * credential in a QR, while *Join a shop* in the farmer app takes the six-character shop code and
 * answers `NOT_FOUND` for anything else (`0328`). The sheet used to caption the invitation with
 * "choose Join a shop and scan this code", which sent farmers to a screen that cannot accept it.
 * That is a copy defect nothing else catches: the screen renders, the QR is valid, and the
 * migration is correct — only the instruction is wrong.
 *
 * The rule pinned here is narrow on purpose: no invitation string may send a farmer to the
 * shop-code door, and the sheet must name where the shop code actually lives.
 */

import { describe, expect, it } from 'vitest';
import { translations } from '@/lib/i18n';

const INVITATION_KEYS = [
  'messages.inviteToApp',
  'messages.inviteToAppHint',
  'messages.newAppCode',
  'messages.appCodeTitle',
  'messages.appCodeScan',
  'messages.appCodeWarn',
  'messages.appInviteMessage',
] as const;

/** The words that only mean the six-character door, in each language. */
const SHOP_CODE_DOOR = ['join a shop', 'join shop', 'دکان سے جڑیں', 'دکان میں شامل'];

describe('the invitation is not advertised as the shop code', () => {
  for (const lang of ['en', 'ur'] as const) {
    it(`${lang}: no invitation string sends the farmer to Join a shop`, () => {
      for (const key of INVITATION_KEYS) {
        const text = String((translations[lang] as Record<string, string>)[key] ?? '').toLowerCase();
        expect(text, `${lang} ${key} must not name the shop-code door`).not.toBe('');
        for (const door of SHOP_CODE_DOOR) {
          expect(text, `${lang} ${key} names "${door}"`).not.toContain(door);
        }
      }
    });
  }

  it('the sheet says where the six-character code comes from', () => {
    for (const lang of ['en', 'ur'] as const) {
      const line = String(
        (translations[lang] as Record<string, string>)['messages.appCodeShopCode'] ?? '',
      );
      expect(line.length, `${lang} must carry messages.appCodeShopCode`).toBeGreaterThan(0);
      // It has to point at the shop code, or it is not doing the job the defect needed.
      expect(line.toLowerCase()).toMatch(lang === 'en' ? /shop code/ : /دکان کا کوڈ/);
    }
  });
});
