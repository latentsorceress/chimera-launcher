# Reads one controller for the GUI (lib/evdev.js): its events go to stdout as they are. "g" on stdin
# takes the controller away from every other program, such as the game its player is in, and "u" gives
# it back. Both wait until nothing is held, or the game would never hear a button being let go.
# An event of type 0xffff answers: value 1 taken, 0 given back, 2 it could not be taken.
import fcntl, os, select, struct, sys, time

EVIOCGRAB, KEY_BYTES = 0x40044590, 96
EVIOCGKEY = (2 << 30) | (KEY_BYTES << 16) | (0x45 << 8) | 0x18
dev = os.open(sys.argv[1], os.O_RDONLY | os.O_NONBLOCK)


def resting(timed_out):
    if any(fcntl.ioctl(dev, EVIOCGKEY, bytes(KEY_BYTES))):
        return False
    for axis in (0, 1):
        try:
            v, lo, hi = struct.unpack('6i', fcntl.ioctl(dev, (2 << 30) | (24 << 16) | (0x45 << 8) | (0x40 + axis), bytes(24)))[:3]
        except OSError:
            continue
        if hi > lo and abs((v - lo) / (hi - lo) - 0.5) > 0.2 and not timed_out:
            return False
    return True


want, taken, since = None, False, 0
while True:
    ready, _, _ = select.select([dev, 0], [], [], 0.03 if want is not None else None)
    if dev in ready:
        try:
            data = os.read(dev, 24 * 64)
        except BlockingIOError:
            data = b''
        except OSError:
            break   # unplugged
        os.write(1, data)
    if 0 in ready:
        cmd = os.read(0, 64)
        if not cmd:
            break
        want, since = cmd[-1:] == b'g', time.monotonic()
    if want is not None and resting(time.monotonic() - since > 2):
        answer = int(want)
        if want != taken:
            try:
                fcntl.ioctl(dev, EVIOCGRAB, int(want))
                taken = want
            except OSError:
                answer = 2
        want = None
        os.write(1, struct.pack('llHHi', 0, 0, 0xffff, 0, answer))
