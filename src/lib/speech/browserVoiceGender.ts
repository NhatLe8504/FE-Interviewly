import type { VoiceGender } from "./voicePreferences";

export function inferBrowserVoiceGender(name: string | null | undefined): VoiceGender | undefined {
  const normalized = name?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (!normalized) return undefined;
  if (/\b(?:female|nu|hoai\s*my|samantha|zira|jenny|aria|jessica|victoria|karen|moira|tessa)\b/.test(normalized)) return "female";
  if (/\b(?:male|nam\s*minh|david|mark|guy|davis|daniel|fred|alex|thomas|jorge|aaron)\b/.test(normalized)) return "male";
  return undefined;
}
