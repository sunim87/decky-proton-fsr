const optiRollback: Record<string,[string,string,string,string]> = {
  "작업 응답을 받지 못했습니다. 요청을 다시 보내지 않고 현재 상태를 확인합니다.": [
    "No reply received. Checking the current status without repeating the operation.",
    "応答がありません。操作を繰り返さずに現在の状態を確認します。",
    "未收到响应。仅检查当前状态，不会重复操作。",
    "未收到回應。只會檢查目前狀態，不會重複操作。"],
  "같은 이름의 파일이 손상됐거나 현재 설치 기록과 일치하지 않습니다. 기존 파일은 유지됩니다.": [
    "The file with this name is damaged or doesn’t match the current installation record. It will be left untouched.",
    "同名のファイルが破損しているか、現在のインストール記録と一致しません。既存のファイルはそのまま残します。",
    "同名文件已损坏或与当前安装记录不符。现有文件将保留。",
    "同名檔案已損毀或與目前的安裝記錄不符。現有檔案將保留。"],
  "이전 빌드를 보관하지 않고 업데이트할 수 있습니다.": [
    "You can still update without saving the previous build.",
    "以前のビルドを保存せずに更新できます。",
    "仍可更新，但不会保存旧版本。",
    "仍可更新，但不會保留舊版本。"],
  "업데이트 전 v10 빌드 보관": ["Keep the previous v10 build", "更新前の v10 ビルドを保存", "保留更新前的 v10 版本", "保留更新前的 v10 版本"],
  "게임별로 한 개만 보관합니다. 업데이트가 성공하면 기존 보관본을 교체합니다.": [
    "Keep one build per game. A successful update replaces the saved copy.",
    "ゲームごとに 1 つ保存します。更新に成功すると、以前の保存分を置き換えます。",
    "每个游戏只保留一个版本。更新成功后会替换原有备份。",
    "每個遊戲只保留一個版本。更新成功後會取代原有備份。"],
  "보관한 v10 빌드": ["Saved v10 build", "保存した v10 ビルド", "已保存的 v10 版本", "已儲存的 v10 版本"],
  "보관한 v10 빌드로 복구할까요?": ["Restore the saved v10 build?", "保存した v10 ビルドに戻しますか？", "恢复到已保存的 v10 版本？", "還原至已儲存的 v10 版本？"],
  "빌드 복구": ["Restore build", "ビルドを復元", "恢复版本", "還原版本"],
  "현재 DLL을 교체합니다. 설정과 Steam 시작 옵션은 유지되며 현재 빌드는 별도로 보관하지 않습니다.": [
    "This replaces the DLLs and keeps your settings and Steam launch options. The current build will not be backed up.",
    "DLL を置き換えます。設定と Steam 起動オプションは維持されます。現在のビルドは保存されません。",
    "将替换 DLL 并保留设置和 Steam 启动选项。不会备份当前版本。",
    "將取代 DLL 並保留設定和 Steam 啟動選項。不會備份目前版本。"],
  "보관한 v10 빌드로 복구했습니다.": ["Restored the saved v10 build.", "保存した v10 ビルドに戻しました。", "已恢复到保存的 v10 版本。", "已還原至儲存的 v10 版本。"],
  "v10 설치 파일이나 보관한 빌드가 변경되었습니다. 게임 정보를 다시 확인하세요.": [
    "The v10 installation or saved build changed. Reload the game details.",
    "v10 のインストールファイルまたは保存したビルドが変更されました。ゲーム情報を再読み込みしてください。",
    "v10 安装文件或已保存的版本已更改。请重新加载游戏信息。",
    "v10 安裝檔或已儲存的版本已變更。請重新載入遊戲資訊。"],
};
export default optiRollback;
