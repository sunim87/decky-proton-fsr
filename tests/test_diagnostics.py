import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from eclipse_mod.diagnostics import builds, snapshot


class Diagnostics(unittest.TestCase):
    def test_filter(self):
        self.assertEqual(builds([
            dict(appid="1", build="123", source="steam"),
            dict(appid="2", build="0", source="steam"),
            dict(appid="3", build="2", source="shortcut")
        ]), {"1": "123"})

    def test_snapshot(self):
        with TemporaryDirectory() as d:
            proc = Path(d)
            for app, module in [(42,"amdxcffx64.dll"), (43,"OptiScaler.dll")]:
                p = proc / str(app)
                p.mkdir()
                (p/"environ").write_bytes(f"SteamAppId={app}\0FSR4_MODEL=int8_lite\0PRIVATE=secret\0".encode())
                (p/"maps").write_text("0000 r-xp /tmp/" + module + "\n")
                (p/"comm").write_text("game")
            uid = proc.stat().st_uid
            self.assertEqual(snapshot(42,uid,proc), dict(matched=1,readable=1,
                             loaded=["FSR SDK"],configured=["모델 int8_lite"]))
            self.assertFalse(snapshot(42,uid+1,proc)["matched"])
            (proc/"42/comm").unlink()
            self.assertEqual(snapshot(42,uid,proc)["loaded"], ["FSR SDK"])
            (proc/"42/maps").unlink()
            self.assertEqual(snapshot(42,uid,proc)["readable"],0)
            with self.assertRaises(ValueError):
                snapshot(0,uid,proc)

    def test_fix5_deleted_mappings_and_model_disagreement(self):
        with TemporaryDirectory() as d:
            pid = Path(d)/"11"
            pid.mkdir()
            (pid/"environ").write_bytes(b"SteamAppId=9\0PROTON_FSR4_MODEL=int8_lite\0FSR4_MODEL=fp8\0")
            (pid/"maps").write_text("000 r-xp /tmp/libMangoHud.so (deleted)\n"
                                    "111 r-xp /tmp/amdxcffx64.dll.backup\n"
                                    "222 r-xp /tmp/d3d11.dll (deleted)\n")
            report = snapshot(9, pid.stat().st_uid, Path(d))
            self.assertEqual(report["loaded"], ["D3D11 (삭제된 파일)", "MangoHud (삭제된 파일)"])
            self.assertEqual(report["configured"], ["모델 fp8", "모델 int8_lite"])

    def test_partial_environment_does_not_match_another_game(self):
        with TemporaryDirectory() as d:
            pid = Path(d) / "123"
            pid.mkdir()
            (pid / "environ").write_bytes(b"SteamAppId=42")
            self.assertFalse(snapshot(42, pid.stat().st_uid, Path(d))["matched"])

    def test_fix4_signed_and_zero_steam_id(self):
        with TemporaryDirectory() as d:
            pid = Path(d)/"1"
            pid.mkdir()
            for env, expected in [(b"SteamAppId=-123\0",1),
                                  (b"SteamAppId=0\0SteamGameId=4294967173\0",1),
                                  (b"SteamAppId=42\0SteamGameId=4294967173\0",0)]:
                with self.subTest(env=env):
                    (pid/"environ").write_bytes(env)
                    self.assertEqual(snapshot(2**32-123,pid.stat().st_uid,Path(d))["matched"],expected)

    def test_audit_mixed_build_data(self):
        rows = [dict(source="steam", appid=a, build=b) for a, b in
                [("1","45"), (2,12), ("",3), ("03",2), ("5",True),
                 (2**32,99), (True,11), (7,{}), (8,0), (9,"0")]]
        self.assertEqual(builds([None, {}, *rows]), {"1":"45", "2":"12"})

    def test_audit_environment_is_configuration_only(self):
        with TemporaryDirectory() as d:
            pid = Path(d)/"1"
            pid.mkdir()
            for prefix in (b"", b"PROTON_"):
                for flag in (b"0", b"1"):
                    values = [b"SteamAppId=42", b"ENABLE_LSFG="+flag, b"PRIVATE=do-not-show"]
                    values.extend(prefix+k+b"="+flag for k in (b"FSR4_UPGRADE", b"MLFG_UPGRADE", b"FSR4_INDICATOR"))
                    (pid/"environ").write_bytes(b"\0".join(values)+b"\0")
                    report = snapshot(42, pid.stat().st_uid, Path(d))
                    self.assertEqual(report["loaded"], [])
                    self.assertEqual(set(report["configured"]), {"LSFG-VK","FSR4","MLFG","버전 표시"} if flag==b"1" else set())

    def test_sweep_lsfg_contradiction_keeps_actual_module_evidence(self):
        with TemporaryDirectory() as d:
            pid = Path(d)/"11"
            pid.mkdir()
            (pid/"maps").write_text("000 r-xp /tmp/liblsfg-vk.so\n")
            for flag in (b"DISABLE_LSFGVK=1", b"DISABLE_LSFG=1", b"ENABLE_LSFG=0"):
                (pid/"environ").write_bytes(b"SteamAppId=42\0LSFGVK_ENV=1\0"+flag+b"\0")
                report = snapshot(42,pid.stat().st_uid,Path(d))
                self.assertEqual(report['configured'],["LSFG-VK 설정 충돌"])
                self.assertEqual(report['loaded'],["LSFG-VK"])
