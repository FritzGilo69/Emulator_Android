#!/usr/bin/env python3
"""Regression test for the pinned upstream gateway ICE configuration patch."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
PATCH = ROOT / "session-manager" / "patches" / "enable-ice-servers.py"

class IcePatchTests(unittest.TestCase):
    def test_patches_upstream_default_stun_block(self):
        with tempfile.TemporaryDirectory() as temp:
            package = Path(temp) / "videobridge_gateway"
            package.mkdir()
            (package / "__init__.py").write_text("")
            source = """import os
import json
class ice:
    class IceServerConfig:
        pass

        # 1. Build default ICE configuration using public STUN server
        ice_config = ice.IceServerConfig()
        stun_server = ice_config.ice_servers.add()
        stun_server.urls.append("stun:stun.l.google.com:19302")
"""
            module = package / "gateway_server.py"
            module.write_text(source)
            env = dict(os.environ, PYTHONPATH=temp)
            result = subprocess.run([sys.executable, str(PATCH)], env=env,
                                    text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            patched = module.read_text()
            self.assertIn("WEBRTC_ICE_SERVERS_JSON", patched)
            self.assertIn("parsed_ice_servers", patched)
            self.assertIn("server.credential = str(item[\"credential\"])", patched)
            compile(patched, str(module), "exec")

if __name__ == "__main__":
    unittest.main()
