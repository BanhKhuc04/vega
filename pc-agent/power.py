"""Lock, sleep or shut down this PC when the brain says so (M14, brief 0020): MQTT topic `vega/system/pc_power`.

The brain only publishes after the owner pressed Confirm, and the broker lets only the brain write this topic (ACL). Here,
on top of that: a retained or stale order (a replay) never runs, nor an unknown action, nor anything off Windows (M12 runs
pc-agent on the Pi 3 too: "shut down the PC" must not shut the Pi down).
"""

import json
import subprocess
import sys
from datetime import datetime, timezone

from opener import POWERSHELL, windir

TOPIC = "vega/system/pc_power"
MAX_AGE_S = 30
COMMANDS = {
    "lock": [windir("System32", "rundll32.exe"), "user32.dll,LockWorkStation"],  # full paths: see windir
    # 'Suspend', not SetSuspendState through rundll32: that one hibernates when hibernation is on
    "sleep": [windir(*POWERSHELL), "-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false)"],
    # 60 s to change your mind: shutdown /a cancels
    "shutdown": [windir("System32", "shutdown.exe"), "/s", "/t", "60", "/c", "VEGAS: shutting down in 60 s. Run shutdown /a to cancel."],
}


def action_of(payload, retained, now=None):
    """The action to run, or (None, why it was dropped)."""
    if retained:
        return None, "retained"
    try:
        msg = json.loads(payload)
        ts = datetime.fromisoformat(msg["ts"].replace("Z", "+00:00"))
        action = msg["action"]
    except (ValueError, KeyError, TypeError, AttributeError):
        return None, "invalid"
    if msg.get("v") != 1 or not isinstance(action, str) or action not in COMMANDS:
        return None, "invalid"
    if ts.tzinfo is None or abs(((now or datetime.now(timezone.utc)) - ts).total_seconds()) > MAX_AGE_S:
        return None, "stale"
    return action, ""


def handle(payload, retained, log, run=subprocess.Popen, platform=sys.platform):
    """Runs the order if it passes every check; returns the action run, or None."""
    action, why = action_of(payload, retained)
    if not action:
        log(f"[power] ignored an order on {TOPIC}: {why}")
        return None
    if platform != "win32":
        log(f"[power] ignored '{action}': power commands only run on Windows")
        return None
    log(f"[power] {action} (confirmed by the owner on VEGAS)")
    run(COMMANDS[action])
    return action
