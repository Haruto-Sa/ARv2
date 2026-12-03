"""Offline planar registration benchmark. Images stay local. Models may fetch weights on first use."""

import argparse
import json
import platform
import resource
import tempfile
import time
from pathlib import Path

import cv2
import numpy as np


def fixture(path):
    rng = np.random.default_rng(194)
    a = np.full((480, 640, 3), 238, np.uint8)
    for _ in range(450):
        x, y = rng.integers([2, 2], [615, 455])
        color = tuple(int(v) for v in rng.integers(0, 210, 3))
        cv2.rectangle(
            a,
            (x, y),
            (x + int(rng.integers(3, 24)), y + int(rng.integers(3, 24))),
            color,
            -1,
        )
    corners = np.float32([[0, 0], [639, 0], [639, 479], [0, 479]])
    h = cv2.getPerspectiveTransform(
        corners, np.float32([[32, 45], [608, 12], [620, 447], [10, 410]])
    )
    b = cv2.warpPerspective(a, h, (640, 480))
    check = np.float32([[95, 87], [530, 92], [494, 367], [93, 350]])
    for name, image in [("a", a), ("b", b)]:
        cv2.imwrite(str(path / (name + ".png")), image)
    return (
        path / "a.png",
        path / "b.png",
        check,
        cv2.perspectiveTransform(check[None], h)[0],
    )


def factory(method, a, b):
    if method in ("ORB", "AKAZE"):
        detect = cv2.ORB_create(1024) if method == "ORB" else cv2.AKAZE_create()

        def run():
            imgs = [cv2.imread(str(p), cv2.IMREAD_GRAYSCALE) for p in (a, b)]
            (ka, da), (kb, db) = [detect.detectAndCompute(i, None) for i in imgs]
            if da is None or db is None:
                return [], []
            pairs = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(da, db, k=2)
            good = [
                pair[0]
                for pair in pairs
                if len(pair) == 2 and pair[0].distance < 0.72 * pair[1].distance
            ]
            return [ka[m.queryIdx].pt for m in good], [kb[m.trainIdx].pt for m in good]

        return run
    import torch

    if method == "ALIKED-LightGlue":
        from lightglue import ALIKED, LightGlue
        from lightglue.utils import load_image, rbd

        extract = ALIKED(max_num_keypoints=1024).eval().cpu()
        match = LightGlue(features="aliked", flash=False).eval().cpu()

        def run():
            fa, fb = [extract.extract(load_image(p).cpu()) for p in (a, b)]
            result = rbd(match({"image0": fa, "image1": fb}))["matches"]
            return (
                rbd(fa)["keypoints"][result[:, 0]].cpu().numpy(),
                rbd(fb)["keypoints"][result[:, 1]].cpu().numpy(),
            )
    else:
        from loma import LoMa
        from loma.loma import LoMaB

        match = LoMa(LoMaB()).eval()

        def run():
            return match.match(str(a), str(b))

    return torch.inference_mode()(run)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--method", choices=["ORB", "AKAZE", "ALIKED-LightGlue", "LoMa"], required=True
    )
    parser.add_argument(
        "--pair",
        type=Path,
        help="JSON with a, b image paths and independent checkA/checkB pixel arrays",
    )
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as folder:
        if args.pair:
            d = json.loads(args.pair.read_text())
            a, b = [args.pair.parent / d[k] for k in ("a", "b")]
            qa, qb = [
                np.asarray(d[k], np.float32).reshape(-1, 2)
                for k in ("checkA", "checkB")
            ]
            if not len(qa) or qa.shape != qb.shape:
                raise ValueError(
                    "Independent point arrays must be nonempty and paired."
                )
        else:
            a, b, qa, qb = fixture(Path(folder))
        start = time.perf_counter()
        run = factory(args.method, a, b)
        loaded = time.perf_counter()
        x, y = run()
        # Do not use matches at the annotated verification points to fit the homography.
        x, y = (
            np.asarray(x, np.float32).reshape(-1, 2),
            np.asarray(y, np.float32).reshape(-1, 2),
        )
        keep = np.all(
            np.linalg.norm(x[:, None, :] - qa[None, :, :], axis=2) > 8, axis=1
        )
        x, y = x[keep], y[keep]
        h, mask = (
            cv2.findHomography(x, y, cv2.RANSAC, 3) if len(x) >= 4 else (None, None)
        )
        result = {
            "method": args.method,
            "synthetic": not bool(args.pair),
            "matches": len(x),
            "inliers": int(mask.sum()) if mask is not None else 0,
            "setupSeconds": round(loaded - start, 3),
            "processingSeconds": round(time.perf_counter() - loaded, 3),
            "checkErrorPx": None,
        }
        if h is not None:
            result["checkErrorPx"] = (
                np.linalg.norm(cv2.perspectiveTransform(qa[None], h)[0] - qb, axis=1)
                .round(3)
                .tolist()
            )
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        result.update(
            host=platform.system() + " " + platform.machine(),
            opencv=cv2.__version__,
            processPeakMiB=round(
                rss / (1024**2 if platform.system() == "Darwin" else 1024), 1
            ),
            device="cpu",
        )
        if args.method == "LoMa":
            from loma.device import device

            result["device"] = str(device)
        print(json.dumps(result))


if __name__ == "__main__":
    main()
