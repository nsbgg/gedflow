import { describe, expect, test } from 'bun:test';
import { repairDemoPortrait } from '../src/utils/demo-portraits';

describe('demo portrait repair', () => {
  test('repairs the mistaken logo in saved fictional demo data without changing the input', () => {
    const person = { id: 'Bart_Simpson', data: { avatar: '/gf.png', images: [{ src: '/gf.png' }, { src: 'data:image/png;base64,custom' }] } };
    const repaired = repairDemoPortrait(person);
    expect(repaired.data.avatar).toBe('https://cdn.thesimpsonsapi.com/500/character/3.webp');
    expect(repaired.data.images[0].src).toBe(repaired.data.avatar);
    expect(repaired.data.images[1].src).toBe('data:image/png;base64,custom');
    expect(person.data.avatar).toBe('/gf.png');
  });

  test('preserves custom portraits and unrelated people', () => {
    const custom = { id: 'Bart_Simpson', data: { avatar: 'data:image/png;base64,custom' } };
    const unrelated = { id: 'someone-else', data: { avatar: '/gf.png' } };
    expect(repairDemoPortrait(custom)).toBe(custom);
    expect(repairDemoPortrait(unrelated)).toBe(unrelated);
    const specialId = { id: '__proto__', data: { avatar: '/gf.png' } };
    expect(repairDemoPortrait(specialId)).toBe(specialId);
  });
});
