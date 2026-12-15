export const providers = [
  [8, "Netflix", "P1874", /^\d{6,8}$/, "https://www.netflix.com/title/"],
  [119, "Amazon Prime Video", "P14440", /^[0-9A-Z]{26}$/, "https://www.primevideo.com/detail/"],
  [283, "Crunchyroll", "P11330", /^[0-9A-Z]{9,10}$/, "https://www.crunchyroll.com/series/"],
] as const;

interface Identity {
  id: number;
  name: string;
}

function registeredProvider({ id, name }: Identity) {
  return providers.find(([service, label]) => service === id && name === label);
}

export function linkableService(service: Identity) {
  return registeredProvider(service) !== undefined;
}

export function providerDomain(service: Identity) {
  const provider = registeredProvider(service);
  if (!provider) return;
  return new URL(provider[4]).hostname.replace(/^www\./, "");
}
