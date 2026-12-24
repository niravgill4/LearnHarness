"""Remove the printed dots from the landscape clips, so the app can draw them in ASCII.

The app's ASCII renderer samples color and brightness per character. Sampling the
halftone exports directly turns into noise, because their dots are about as large as a
character. This averages the dots away and keeps each scene's own color, light and motion.
The source clips in public/landscapes stay untouched.

Usage: python3 scripts/clear-landscapes.py [scene ...]   (needs ffmpeg and numpy)
"""
import subprocess
import sys

import numpy as np

# Distance between dots, in pixels, at the 720px working width.
DOT_PITCH = {
    "rainforest-falls-mist": 10.36,
    "lighthouse-storm": 10.36,
    "cherry-blossom-river": 10.36,
    "camel-caravan-dusk": 10.36,
    "autumn-pagoda-maples": 10.36,
    "balloon-valley-sunrise": 5.72,
    "elephants-at-waterhole": 10.36,
    "floating-islands": 10.36,
    "sea-cliff-puffins": 10.36,
}
WORK = (720, 405)
OUT = (320, 180)
FOLDER = "public/landscapes"


def blur(image, kernel):
    reach = len(kernel) // 2
    for axis in (0, 1):
        padded = np.pad(image, [(reach, reach) if i == axis else (0, 0) for i in range(3)], mode="edge")
        size = image.shape[axis]
        result = np.zeros_like(image)
        for i, weight in enumerate(kernel):
            result += np.float32(weight) * (padded[i:i + size] if axis == 0 else padded[:, i:i + size])
        image = result
    return image


def clear(scene):
    width, height = WORK
    sigma = DOT_PITCH[scene] / 2 * 0.46
    reach = int(np.ceil(2.6 * sigma))
    kernel = np.exp(-0.5 * (np.arange(-reach, reach + 1) / sigma) ** 2)
    kernel /= kernel.sum()
    clip = f"{FOLDER}/clear/{scene}.mp4"
    reader = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-i", f"{FOLDER}/{scene}.mp4", "-vf", f"scale={width}:{height}:flags=area",
         "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE)
    writer = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{width}x{height}", "-r", "24", "-i", "-",
         "-vf", f"scale={OUT[0]}:{OUT[1]}:flags=area", "-c:v", "libx264", "-crf", "20", "-preset", "slow",
         "-pix_fmt", "yuv420p", "-movflags", "+faststart", clip], stdin=subprocess.PIPE)
    while len(raw := reader.stdout.read(width * height * 3)) == width * height * 3:
        frame = np.frombuffer(raw, np.uint8).reshape(height, width, 3).astype(np.float32) / 255
        light = frame.max(2, keepdims=True)
        # Weight color by brightness: the ink between dots is black and carries no hue.
        weight = light ** 3 + 1e-4
        mixed = blur(np.concatenate([frame * weight, weight, light], 2), kernel)
        hue = mixed[..., :3] / mixed[..., 3:4]
        peak = hue.max(2, keepdims=True) + 1e-3
        value = np.clip(mixed[..., 4:5] / 0.72, 0, 1) ** 0.62
        result = np.clip(hue / peak * (value * (0.35 + 0.65 * np.clip(peak, 0, 1))), 0, 1)
        writer.stdin.write((result * 255).astype(np.uint8).tobytes())
    reader.stdout.close()
    writer.stdin.close()
    if any([writer.wait(), reader.wait()]):
        raise SystemExit(f"ffmpeg failed for {scene}")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "1", "-i", clip, "-frames:v", "1", "-c:v", "libwebp",
                    "-quality", "88", f"{FOLDER}/clear/{scene}.webp"], check=True)


for name in sys.argv[1:] or DOT_PITCH:
    clear(name)
