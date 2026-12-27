// Fixed shell program only. Proton and Steam arguments stay separate argv entries.
const steps = [
  'a=("$@")',
  'for i in "${!a[@]}"; do case "${a[i]}" in */HYP.exe|HYP.exe) a[i]="${a[i]%HYP.exe}games/ZenlessZoneZero Game/ZenlessZoneZero.exe"; break;; esac; done',
  'export DXVK_CONFIG="${DXVK_CONFIG:+$DXVK_CONFIG;}dxgi.customVendorId=10DE;dxgi.hideAmdGpu=True;dxgi.hideNvidiaGpu=False;dxgi.customDeviceId=2786;dxgi.customDeviceDesc=\\"NVIDIA GeForce RTX 4070\\""',
  'exec "${a[@]}"',
];
const script = steps.join("; ");
export const zenlessCommand = "bash -c '" + script + "' -- %command%";

// Keep the DXVK profile, but let Steam pass the original executable to Proton.
export const zenlessLauncherCommand = "bash -c '" + steps[2] + '; exec "$@"' + "' -- %command%";
export function zenlessMode(text: string | null) {
  if (text?.includes(zenlessCommand)) return true;
  if (text?.includes(zenlessLauncherCommand)) return false;
  return undefined;
}
export function unwrapZenless(text: string) {
  return text.replace(zenlessCommand, "%command%").replace(zenlessLauncherCommand, "%command%");
}
export function wrapZenless(text: string, skip = true) {
  text = unwrapZenless(text);
  if (text.split(/%command%/i).length !== 2 || !/(?:^|\s)%command%(?=\s|$)/.test(text) ||
      /(?:^|\s)(?:\S*\/)?(?:bash|sh|zsh|dash)\s|HYP\.exe|ZenlessZoneZero\.exe/i.test(text))
    throw Error("기존 런처 명령을 확인하세요. 젠레스 존 제로 런처 건너뛰기를 중복 적용할 수 없습니다.");
  return text.replace("%command%", () => skip ? zenlessCommand : zenlessLauncherCommand);
}
