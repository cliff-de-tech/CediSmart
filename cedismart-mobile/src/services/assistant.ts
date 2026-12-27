export type VoicePersona = 'akosua' | 'kwame' | 'esi';

export const VOICE_PERSONAS: Record<
  VoicePersona,
  { name: string; label: string; gender: 'female' | 'male'; desc: string }
> = {
  akosua: { name: 'Akosua', label: '👩 Akosua', gender: 'female', desc: 'Warm Female' },
  kwame: { name: 'Kwame', label: '👨 Kwame', gender: 'male', desc: 'Confident Male' },
  esi: { name: 'Esi', label: '👩 Esi', gender: 'female', desc: 'Energetic Female' },
};

// Spoken once on opening a call, with matching locally bundled neural audio.
export const CALL_INTRODUCTIONS: Record<VoicePersona, string> = {
  akosua: 'Hello! Thank you for calling CediSmart. This is Akosua, your personal finance assistant. How may I help you?',
  kwame: 'Good day! Kwame here from CediSmart. How can I assist you with your finances today?',
  esi: 'Hi there! You’re through to CediSmart. I’m Esi. What can I help you with today?',
};

export const assistants = Object.keys(VOICE_PERSONAS) as VoicePersona[];
export const isAssistant = (key: unknown): key is VoicePersona => assistants.includes(key as VoicePersona);

export function durationLabel(seconds: number) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

// Only acknowledge short, unambiguous social messages. Never signal that a payment succeeded.
export function assistantReaction(text: string, persona: VoicePersona) {
  const line = text
    .trim()
    .toLowerCase()
    .replace(/[.!😊🙏🎉❤️\s]+$/gu, '');
  if (
    /^(thanks( so much| a lot)?|thank you( so much)?|medaase|much appreciated)(,? (akosua|kwame|esi))?$/.test(
      line,
    )
  )
    return { akosua: '❤️', kwame: '🙌', esi: '😊' }[persona];
  if (/^i (finally )?(reached|hit|met) my savings goal$/.test(line))
    return { akosua: '👏', kwame: '🙌', esi: '🎉' }[persona];
  if (/^(haha(ha)*|lol|😂+)$/.test(line)) return '😄';
  return undefined;
}
