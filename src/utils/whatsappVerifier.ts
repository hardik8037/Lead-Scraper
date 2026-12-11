import { formatPhoneNumber, canHaveWhatsapp } from "./phone";

/** "Yes" when the number is a mobile line for its country (only mobiles can have WhatsApp). Not a live check. */
export function verifyWhatsappNumber(phone: string, countryIso?: string): { hasWhatsapp: string; whatsappUrl: string } {
  const d = phone ? formatPhoneNumber(phone, countryIso) : "";
  if (!d || !canHaveWhatsapp(d)) return { hasWhatsapp: "No", whatsappUrl: "" };
  return { hasWhatsapp: "Yes", whatsappUrl: `https://wa.me/${d}` };
}
