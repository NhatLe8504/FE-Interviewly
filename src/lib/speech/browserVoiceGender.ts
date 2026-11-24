import type { VoiceGender } from "./voicePreferences";

export function inferBrowserVoiceGender(name: string | null | undefined): VoiceGender | undefined {
  const normalized = name?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (!normalized) return undefined;
  if (
    /\b(?:female|nu|hoai\s*my|hoaimy|linh|mai\s*chi|bao\s*trang|ha\s*my|kim\s*oanh|ngoc\s*lan|kim\s*chi|samantha|zira|jenny|aria|jessica|victoria|karen|moira|tessa|ava|emma|michelle|sonia|libby|xiaoxiao|nanami|sunhi|denise|katja|elvira)\b/.test(
      normalized
    )
  ) {
    return "female";
  }
  if (
    /\b(?:male|nam|nam\s*minh|namminh|an|minh|quang\s*minh|gia\s*huy|huu\s*duc|tien\s*dat|david|mark|guy|davis|daniel|fred|alex|thomas|jorge|aaron|andrew|brian|christopher|eric|steffan|ryan|liam|william|james|yunxi|keita|injoon|henri|conrad|alvaro)\b/.test(
      normalized
    )
  ) {
    return "male";
  }
  return undefined;
}

export function inferServerVoiceGender(voiceId: string | null | undefined): VoiceGender | undefined {
  const id = voiceId?.toLowerCase() ?? "";
  if (!id) return undefined;
  if (
    id.includes("quangminh") ||
    id.includes("giahuy") ||
    id.includes("huuduc") ||
    id.includes("tiendat") ||
    id.includes("namminh") ||
    id.includes("guyneural") ||
    id.includes("yunxineural") ||
    id.includes("keitaneural") ||
    id.includes("injoonneural") ||
    id.includes("henrineural") ||
    id.includes("conradneural") ||
    id.includes("alvaroneural")
  ) {
    return "male";
  }
  if (
    id.includes("baotrang") ||
    id.includes("maichi") ||
    id.includes("hamy") ||
    id.includes("kimoanh") ||
    id.includes("hoaimy") ||
    id.includes("jennyneural") ||
    id.includes("xiaoxiaoneural") ||
    id.includes("nanamineural") ||
    id.includes("sunhineural") ||
    id.includes("deniseneural") ||
    id.includes("katjaneural") ||
    id.includes("elviraneural") ||
    id.startsWith("vieneu:")
  ) {
    return "female";
  }
  return undefined;
}
