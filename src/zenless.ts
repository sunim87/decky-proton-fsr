// Fixed shell program only. Proton and Steam arguments stay separate argv entries.
const script = [
  'a=("$@")',
  'for i in "${!a[@]}"; do case "${a[i]}" in */HYP.exe|HYP.exe) a[i]="${a[i]%HYP.exe}games/ZenlessZoneZero Game/ZenlessZoneZero.exe"; break;; esac; done',
  'export DXVK_CONFIG="${DXVK_CONFIG:+$DXVK_CONFIG;}dxgi.customVendorId=10DE;dxgi.hideAmdGpu=True;dxgi.hideNvidiaGpu=False;dxgi.customDeviceId=2786;dxgi.customDeviceDesc=\\"NVIDIA GeForce RTX 4070\\""',
  'exec "${a[@]}"',
].join("; ");
export const zenlessCommand = "bash -c '" + script + "' -- %command%";

export function wrapZenless(text: string) {
  if (text.includes(zenlessCommand)) return text;
  if (text.split(/%command%/i).length !== 2 || !/(?:^|\s)%command%(?=\s|$)/.test(text) ||
      /(?:^|\s)(?:\S*\/)?(?:bash|sh|zsh|dash)\s|HYP\.exe|ZenlessZoneZero\.exe/i.test(text))
    throw Error("기존 런처 명령을 확인하세요. 젠레스 존 제로 런처 건너뛰기를 중복 적용할 수 없습니다.");
  return text.replace("%command%", () => zenlessCommand);
}
