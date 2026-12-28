import { toaster as decky } from "@decky/api";
import { t } from "./index";

// Localize the notification copy only. Decky's toast object and callbacks
// are shared with the host and must not be mutated.
export const toaster = {
  toast(message: Parameters<typeof decky.toast>[0], literalTitle = false) {
    const toast = { ...message };
    if (!literalTitle && typeof toast.title === "string") toast.title = t(toast.title);
    if (typeof toast.body === "string") toast.body = t(toast.body);
    return decky.toast(toast);
  },
};
