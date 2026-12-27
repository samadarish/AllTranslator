import { describe, expect, it } from 'vitest';
import { isUsefulChineseTranslation, isUsefulEnglishTranslation } from '../lib/translation-validation';

describe('Chinese writing validation', () => {
  it('accepts short translations and Chinese mixed with a name, number or URL', () => {
    expect(isUsefulChineseTranslation('Yes', '是')).toBe(true);
    expect(isUsefulChineseTranslation('Order 42 for Sam', 'Sam 的订单 42')).toBe(true);
    expect(isUsefulChineseTranslation('Check https://example.com', '查看 https://example.com')).toBe(true);
    expect(isUsefulChineseTranslation('Hello!', 'Hello!')).toBe(false);
    expect(isUsefulChineseTranslation('Hello!', 'Ni hao!')).toBe(false);
  });

  it.each(['你好', '42!', 'https://example.org/path', 'test@example.org', '@username', '{first_name}'])(
    'allows already Chinese or non-prose selections to stay intact (%s)',
    (text) => expect(isUsefulChineseTranslation(text, text)).toBe(true),
  );
});

describe('English translation validation', () => {
  it('accepts an English translation of non-Latin text', () => {
    expect(isUsefulEnglishTranslation('ProtonMail 能不能自动注册?', 'Can ProtonMail register automatically?')).toBe(
      true,
    );
  });

  it('rejects unchanged or paraphrased non-English output', () => {
    expect(isUsefulEnglishTranslation('大量出售官方账号', '大量出售官方账号')).toBe(false);
    expect(isUsefulEnglishTranslation('大量出售官方账号', '官方账号大量出售')).toBe(false);
  });

  it('validates single Han characters and mixed labels even when most letters are Latin', () => {
    expect(isUsefulEnglishTranslation('新', '新')).toBe(false);
    expect(isUsefulEnglishTranslation('新', '新！')).toBe(false);
    expect(isUsefulEnglishTranslation('新', 'New')).toBe(true);
    expect(isUsefulEnglishTranslation('Telegram 群', 'Telegram 群')).toBe(false);
    expect(isUsefulEnglishTranslation('Telegram 群', 'Telegram group')).toBe(true);
    expect(isUsefulEnglishTranslation('Telegram 订阅', 'Telegram subscription 订阅')).toBe(false);
    expect(isUsefulEnglishTranslation('新消息来自张三', 'New message from 张三')).toBe(true);
  });

  it('allows Latin names to remain unchanged', () => {
    expect(isUsefulEnglishTranslation('ProtonMail', 'ProtonMail')).toBe(true);
  });
});
