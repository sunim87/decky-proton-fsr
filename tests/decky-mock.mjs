// Stands in for @decky/ui and @decky/api in the unit tests.
// decky-contract.test.mjs compares it with the real packages.
export const toaster = {}, ConfirmModal = () => null, showModal = () => {};
export const Router = {}, Navigation = { Navigate() {}, CloseSideMenus() {} };
export const call = (...args) => globalThis.backend(...args);
export const callable = (name) => (...args) => call(name, ...args);
export const findModuleChild = () => null;
export const sleep = async () => {};
