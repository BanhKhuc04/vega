# PlatformIO dynamic build flag (brief 0036): the firmware version a board reports on `diag` is the repo's short commit.
import subprocess

try:
    rev = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], text=True, stderr=subprocess.DEVNULL).strip()
except Exception:
    rev = "dev"
print('-DVEGA_FW=\\"%s\\"' % (rev or "dev"))
