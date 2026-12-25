"""Loads the bedroom program without any device, network or Windows, in a throwaway folder."""
import importlib.util, os, sys, tempfile, types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _no_network(*a, **k):
    raise OSError("no network in tests")


def load_hub():
    for name in ("aiohttp", "broadlink", "bleak", "kasa"):
        m = types.ModuleType(name)
        if name == "aiohttp":
            m.web = types.SimpleNamespace(Application=object, middleware=lambda f: f, Request=object, Response=object, json_response=None)
            m.ClientSession = object
            m.ClientTimeout = lambda **k: None
        if name == "bleak":
            m.BleakClient = m.BleakScanner = None
        if name == "kasa":
            m.Discover = m.SmartPlug = None
        sys.modules[name] = m
    folder = Path(tempfile.mkdtemp(prefix="solace-hub-test-"))
    sys.frozen = True
    os.environ["LOCALAPPDATA"] = str(folder)
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(ROOT / "hub"))
    spec = importlib.util.spec_from_file_location("solace_hub", ROOT / "hub" / "solace_hub.py")
    hub = importlib.util.module_from_spec(spec)
    sys.modules["solace_hub"] = hub
    spec.loader.exec_module(hub)
    del sys.frozen
    # No test ever reaches a real lamp, puck or TV on the home network.
    hub.LifxLanController.discover_sync = lambda self, *a, **k: []
    hub.BestConPuckController.discover_sync = lambda self, *a, **k: None
    hub.RokuTvController.discover_sync = lambda self, *a, **k: []
    hub.socket = types.SimpleNamespace(**{k: getattr(hub.socket, k) for k in dir(hub.socket) if k.isupper()}, timeout=TimeoutError, socket=_no_network)
    import solace_lamps
    solace_lamps.socket = hub.socket
    hub.TEST_FOLDER = folder
    return hub
