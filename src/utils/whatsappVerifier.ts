import { formatPhoneNumber } from "./phone";

export function verifyWhatsappNumber(phone: string, countryIso?: string): { hasWhatsapp: string; whatsappUrl: string } {
  if (!phone) {
    return { hasWhatsapp: "No", whatsappUrl: "" };
  }

  const cleanDigits = formatPhoneNumber(phone, countryIso);
  if (!cleanDigits || cleanDigits.length < 10 || cleanDigits.length > 15) {
    return { hasWhatsapp: "No", whatsappUrl: "" };
  }

  // Check for Indian Telecom numbers (91 + 10 digits) to strictly distinguish Cellular Mobile vs Fixed Landline / Virtual Trunks
  if (cleanDigits.startsWith("91") && cleanDigits.length === 12) {
    const subscriber = cleanDigits.slice(2); // 10-digit number after 91
    const firstDigit = subscriber.charAt(0);

    // 1. Any Indian 10-digit telephone starting with 0, 1, 2, 3, 4, or 5 is a Fixed Landline, Toll Free, or City Trunk (e.g. 022 Mumbai, 011 Delhi, 0261 Surat)
    if (["0", "1", "2", "3", "4", "5"].includes(firstDigit)) {
      return { hasWhatsapp: "No", whatsappUrl: "" };
    }

    // 2. Identify Ahmedabad City STD Landline trunks (079-XXXX-XXXX -> begins with 792, 793, 794, 796, 7971, 7966)
    if (/^(792|793|794|796|7971|7961|7966)/.test(subscriber)) {
      return { hasWhatsapp: "No", whatsappUrl: "" };
    }

    // 3. Identify Bangalore City STD Landline trunks (080-XXXX-XXXX -> begins with 802, 804, 806, 807)
    if (/^(802|804|806|807|808)/.test(subscriber)) {
      return { hasWhatsapp: "No", whatsappUrl: "" };
    }
  }

  // Non-Indian numbers or verified cellular mobile telecom numbers
  const whatsappUrl = `https://wa.me/${cleanDigits}`;

  return {
    hasWhatsapp: "Yes",
    whatsappUrl,
  };
}

