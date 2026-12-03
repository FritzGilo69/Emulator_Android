#!/usr/bin/env python3
"""Patch Google's pinned WebRTC gateway to accept deployment-provided ICE servers."""
from pathlib import Path
import importlib.util

spec = importlib.util.find_spec("videobridge_gateway.gateway_server")
if spec is None or not spec.origin:
    raise SystemExit("Could not locate videobridge_gateway.gateway_server")
path = Path(spec.origin)
source = path.read_text()
old = '''        # 1. Build default ICE configuration using public STUN server
        ice_config = ice.IceServerConfig()
        stun_server = ice_config.ice_servers.add()
        stun_server.urls.append("stun:stun.l.google.com:19302")
'''
new = '''        # Use the same configured ICE servers for the emulator and browser.
        # The upstream demo hard-codes public STUN, which cannot relay media
        # for browsers that cannot reach a container's private ICE candidates.
        ice_config = ice.IceServerConfig()
        configured_ice_servers = os.environ.get("WEBRTC_ICE_SERVERS_JSON", "").strip()
        if configured_ice_servers:
            parsed_ice_servers = json.loads(configured_ice_servers)
            if not isinstance(parsed_ice_servers, list) or not parsed_ice_servers:
                raise ValueError("WEBRTC_ICE_SERVERS_JSON must be a non-empty JSON array")
            for item in parsed_ice_servers:
                if not isinstance(item, dict):
                    raise ValueError("Each ICE server must be a JSON object")
                urls = item.get("urls")
                if isinstance(urls, str):
                    urls = [urls]
                if not isinstance(urls, list) or not urls or not all(isinstance(url, str) and url for url in urls):
                    raise ValueError("Each ICE server must have a non-empty urls string or array")
                server = ice_config.ice_servers.add()
                server.urls.extend(urls)
                if item.get("username"):
                    server.username = str(item["username"])
                if item.get("credential"):
                    server.credential = str(item["credential"])
        else:
            stun_server = ice_config.ice_servers.add()
            stun_server.urls.append("stun:stun.l.google.com:19302")
'''
if source.count(old) != 1:
    raise SystemExit(f"Expected exactly one ICE configuration block; found {source.count(old)}")
path.write_text(source.replace(old, new))
compile(path.read_text(), str(path), "exec")
print(f"Patched {path}")
