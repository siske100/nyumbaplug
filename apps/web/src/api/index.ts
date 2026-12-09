import { hasBackend } from "@/lib/supabase";
import { demoAccountApi, demoAmbassadorApi, demoChatApi, demoLandlordApi, demoRole, demoSessionFor, endDemo, isDemo } from "./demo";
import { mockApi } from "./mock";
import { supabaseApi } from "./supabase";
import type { Api } from "./types";

/** The one import every screen uses. With Supabase settings present the real backend is used, otherwise the development stand-in. */
const base: Api = hasBackend ? supabaseApi : mockApi;

/** While the demo is on, the landlord screens talk to made-up data in the browser. Everything else, and everyone else, is untouched. */
export const api: Api = new Proxy(base, {
  get(target, key, receiver) {
    if (isDemo()) {
      if (key === "landlord") return demoLandlordApi;
      if (key === "ambassador") return demoAmbassadorApi;
      if (key === "chat") return demoChatApi;
      if (key === "account") return demoAccountApi;
      if (key === "getSession") return async () => demoSessionFor(demoRole());
      if (key === "signOut") return async () => { endDemo(); };
    }
    return Reflect.get(target, key, receiver);
  },
});
export { hasBackend };
