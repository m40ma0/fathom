#!/usr/bin/env python3
"""Browser checks for Fathom's crowd spawn and completed-walk reveal.

Run with `pnpm dev` active. Requires Python Playwright, Pillow, and Chrome.
Set FATHOM_BASE_URL or CHROME_BIN to use non-default local addresses.
"""

from __future__ import annotations

import io
import json
import math
import os
import re
import sys
import time
from pathlib import Path

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright


BASE_URL = os.environ.get("FATHOM_BASE_URL", "http://localhost:5173").rstrip("/")
CHROME_BIN = os.environ.get("CHROME_BIN")
if not CHROME_BIN:
    candidate = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    CHROME_BIN = str(candidate) if candidate.exists() else None
GOLDEN_DIR = Path(__file__).parent / "goldens"

TEST_CLOCK = """
(() => {
  const realNow = performance.now.bind(performance);
  window.__fathomFakeTime = null;
  Object.defineProperty(performance, 'now', {
    configurable: true,
    value: () => window.__fathomFakeTime === null ? realNow() : window.__fathomFakeTime
  });
  window.__enableFathomTestClock = () => { window.__fathomFakeTime = realNow(); };
  window.__advanceFathomTestClock = (ms) => { window.__fathomFakeTime += ms; };
})();
"""


def fail(message: str) -> None:
    raise AssertionError(message)


def marker_pixel(color: tuple[int, int, int], people: bool) -> bool:
    red, green, blue = color
    if people:
        return (blue > red * 1.12 and blue > green * 0.95 and red < 160) or (green > red * 1.12 and blue > red * 1.05 and green < 190) or (red > blue * 1.1 and blue > green * 1.05 and red < 180)
    return green > 65 and green > red * 1.25 and green > blue * 1.05 and red < 130


def marker_coverage(page, people: bool) -> tuple[float, tuple[int, int]]:
    screenshot = page.locator("canvas").screenshot()
    image = Image.open(io.BytesIO(screenshot)).convert("RGB")
    width, height = image.size
    if people:
        # Realistic group colors are varied (blue, teal, olive, and rust), and
        # the horizon sits above the figures in aisle views. Sample the crowd
        # band and count the more saturated body colors, not just rust pixels
        # in the ground half of the frame.
        crowd_band = image.crop((0, int(height * 0.2), width, int(height * 0.56)))
        marker_pixels = sum(1 for pixel in crowd_band.getdata() if marker_pixel(pixel, True))
        return marker_pixels / (width * (crowd_band.height)), image.size
    below_horizon = image.crop((0, height // 2, width, height))
    marker_pixels = sum(1 for pixel in below_horizon.getdata() if marker_pixel(pixel, people))
    return marker_pixels / (width * (height - height // 2)), image.size


def wade_first_person_metrics(page) -> dict[str, float | int]:
    toggle = page.get_by_role("button", name=re.compile(r"^Third person · V"))
    if toggle.count():
        toggle.evaluate("element => element.click()")
        page.wait_for_timeout(120)
    image = Image.open(io.BytesIO(page.locator("canvas").screenshot())).convert("RGB")
    lower = image.crop((0, int(image.height * 0.54), image.width, image.height))
    variance = sum(ImageStat.Stat(lower).stddev) / 3
    tile_size = 24
    textured = 0
    tiles = 0
    for y in range(0, lower.height - tile_size + 1, tile_size):
        for x in range(0, lower.width - tile_size + 1, tile_size):
            tile = lower.crop((x, y, x + tile_size, y + tile_size))
            tile_variance = sum(ImageStat.Stat(tile).stddev) / 3
            textured += tile_variance >= 14
            tiles += 1
    return {"brightness_color_variance": variance, "textured_material_coverage": textured / max(1, tiles), "tiles": tiles}


def verify_wade_content(page, label: str) -> dict[str, float | int]:
    debug = page.evaluate("window.__fathomWalkerDebug.read()")
    visible_items = int(debug.get("wadeItemsWithin5") or 0)
    if visible_items < 150:
        fail(f"{label} exposes only {visible_items} surface items within 5 m of the walker; need at least 150.")
    metrics = wade_first_person_metrics(page)
    if metrics["textured_material_coverage"] < 0.60 or metrics["brightness_color_variance"] < 20:
        fail(f"{label} first-person material view is too flat: {metrics}.")
    back = page.get_by_role("button", name=re.compile(r"^First person · V"))
    if back.count():
        back.evaluate("element => element.click()")
        wait_for_camera_stable(page, f"{label} first-person camera")
    return {"visible_items_within_5m": visible_items, **metrics}


def verify_crowd_both_sides(page, label: str) -> dict[str, float]:
    image = Image.open(io.BytesIO(page.locator("canvas").screenshot())).convert("RGB")
    band = image.crop((0, int(image.height * 0.18), image.width, int(image.height * 0.58)))
    halves = [band.crop((0, 0, band.width // 2, band.height)), band.crop((band.width // 2, 0, band.width, band.height))]
    coverage = [sum(1 for pixel in half.getdata() if marker_pixel(pixel, True)) / (half.width * half.height) for half in halves]
    if min(coverage) < 0.003:
        fail(f"{label} crowd is not visible on both sides of the aisle: left/right coverage {coverage}.")
    return {"left_coverage": coverage[0], "right_coverage": coverage[1]}


def verify_observation_sky(page) -> dict[str, float]:
    image = Image.open(io.BytesIO(page.locator("canvas").screenshot())).convert("RGB")
    # The completed pile is eight metres tall, but the low view should still
    # leave open sky above its stepped profile instead of placing the camera
    # beneath a horizontal layer.
    upper_scene = image.crop((int(image.width * 0.35), 0, int(image.width * 0.8), int(image.height * 0.12)))
    sky_pixels = sum(1 for red, green, blue in upper_scene.getdata() if red > 175 and green > 160 and blue > 145 and max(red, green, blue) - min(red, green, blue) < 70)
    sky_coverage = sky_pixels / max(1, upper_scene.width * upper_scene.height)
    if sky_coverage < 0.5:
        fail(f"The 1.7 m observation view still has no clear sky above the pile (sky coverage {sky_coverage:.1%}).")
    return {"upper_sky_coverage": sky_coverage}


def run_golden_walk(page, slug: str, key: str, renderer: str) -> list[dict[str, float | str]]:
    suffix = "?renderer=webgl" if renderer == "webgl" else ""
    page.goto(f"{BASE_URL}/w/{slug}{suffix}", wait_until="domcontentloaded", timeout=30000)
    page.get_by_role("button", name="Enter the world").click(timeout=20000)
    page.wait_for_function(f"document.querySelector('.render-chip')?.innerText.toLowerCase().includes('{renderer}')", timeout=30000)
    shots = [capture_golden(page, f"{key}-{renderer}-spawn")]
    if key == "hunger":
        verify_crowd_both_sides(page, "Hunger golden spawn")
    rail = page.get_by_role("button", name=re.compile("Guided rail"))
    if rail.count() and rail.get_attribute("aria-pressed") != "true":
        rail.evaluate("element => element.click()")
    page.evaluate("window.__enableFathomTestClock()")
    distance = 0.0
    for _ in range(35):
        page.evaluate("window.__advanceFathomTestClock(500)")
        page.wait_for_timeout(16)
        try:
            distance = float(page.locator(".hud-metric strong").first.inner_text().split()[0])
        except (ValueError, IndexError):
            distance = 0.0
        if distance >= 15:
            break
    if distance < 15:
        fail(f"{key} did not reach the fixed 15 m screenshot pose; it reached {distance:.1f} m.")
    shots.append(capture_golden(page, f"{key}-{renderer}-15m"))
    if key == "hunger":
        verify_crowd_both_sides(page, "Hunger golden 15 m")
    if key in ("food-wade", "sg-plastic"):
        verify_wade_content(page, f"{key} {renderer}")
    # The walk clock is deterministic, so a larger advance can cover the long
    # straight section without hundreds of costly browser round trips. Keep
    # the 15 m golden above at 500 ms resolution; only the final reveal needs
    # these coarse steps.
    frames = 0
    while page.locator(".end-card").count() == 0 and frames < 24:
        page.evaluate("window.__advanceFathomTestClock(15000)")
        page.wait_for_timeout(16)
        frames += 1
    if page.locator(".end-card").count() == 0:
        fail(f"{key} did not reach its fixed final-reveal screenshot pose.")
    shots.append(capture_golden(page, f"{key}-{renderer}-final", selector=".drone-reveal img"))
    return shots


def capture_golden(page, key: str, selector: str = "canvas") -> dict[str, float | str]:
    rect = page.locator(selector).evaluate("""element => {
      const box = element.getBoundingClientRect();
      const left = Math.max(0, box.left);
      const top = Math.max(0, box.top);
      return { x: left, y: top, width: Math.min(innerWidth, box.right) - left, height: Math.min(innerHeight, box.bottom) - top };
    }""")
    if rect["width"] <= 0 or rect["height"] <= 0:
        fail(f"The {key} screenshot target is outside the viewport: {rect}.")
    screenshot = Image.open(io.BytesIO(page.screenshot(clip=rect, animations="disabled"))).convert("RGB")
    current = screenshot.resize((160, 90), Image.Resampling.BOX)
    path = GOLDEN_DIR / f"{key}.png"
    golden_updates = {item.strip() for item in os.environ.get("FATHOM_UPDATE_GOLDENS", "").split(",") if item.strip()}
    if os.environ.get("FATHOM_UPDATE_GOLDENS") == "1" or key in golden_updates:
        GOLDEN_DIR.mkdir(parents=True, exist_ok=True)
        current.save(path)
        return {"golden": str(path.relative_to(Path(__file__).parent)), "updated": 1.0}
    if not path.exists():
        fail(f"Missing golden screenshot {path.name}; review the scene and run with FATHOM_UPDATE_GOLDENS=1 to approve it.")
    expected = Image.open(path).convert("RGB")
    if expected.size != current.size:
        fail(f"Golden screenshot {path.name} has size {expected.size}; expected {current.size}.")
    difference = ImageChops.difference(current, expected)
    average = sum(ImageStat.Stat(difference).mean) / 3
    high_difference = sum(1 for pixel in difference.getdata() if max(pixel) > 45) / (current.width * current.height)
    # The crowd is animated in the canvas, so its pose can shift between runs
    # even with the walk clock fixed. Keep the affected area guard strict while
    # allowing a small mean-color change in those crowd captures.
    mean_limit = 14
    if key.startswith("hunger-"):
        mean_limit = 24 if key.endswith("-15m") else 20
    if average > mean_limit or high_difference > 0.24:
        fail(f"{key} differs from its screenshot golden (mean pixel difference {average:.1f}/{mean_limit}, high-difference area {high_difference:.1%}).")
    return {"golden": str(path.relative_to(Path(__file__).parent)), "mean_pixel_difference": average, "high_difference_area": high_difference}


def choose_world(worlds: list[dict], predicate, label: str) -> str:
    world = next((item for item in worlds if predicate(item)), None)
    if world is None:
        fail(f"Required {label} world is not in the local gallery.")
    return world["id"]


def open_altitude_at(page, slug: str, target_m: float) -> dict:
    page.emulate_media(reduced_motion="reduce")
    page.goto(f"{BASE_URL}/w/{slug}?renderer=webgl", wait_until="domcontentloaded", timeout=30000)
    page.get_by_role("button", name="Enter the world").click(timeout=20000)
    page.wait_for_function("document.querySelector('.render-chip')?.innerText.toLowerCase().includes('webgl')", timeout=30000)
    page.get_by_role("button", name="Skip to reveal").click(timeout=10000)
    page.get_by_role("button", name="Explore altitude").click(timeout=10000)
    page.locator("#altitude-slider").wait_for(timeout=10000)
    page.wait_for_function("window.__fathomWalkerDebug?.read().altitudeMaxM > 1.7", timeout=15000)
    maximum = float(page.evaluate("window.__fathomWalkerDebug.read().altitudeMaxM"))
    target = min(target_m, maximum)
    slider_value = round(math.log(target / 1.7) / math.log(maximum / 1.7) * 1000)
    actual = 1.7 * (maximum / 1.7) ** (slider_value / 1000)
    page.locator("#altitude-slider").evaluate("(element, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, String(value)); element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true })); }", slider_value)
    page.wait_for_function(f"Math.abs(window.__fathomWalkerDebug.read().cameraY - {actual}) < 0.5", timeout=15000)
    return page.evaluate("window.__fathomWalkerDebug.read()")


def wait_for_camera_stable(page, label: str, advance_test_clock: bool = False) -> None:
    try:
        page.wait_for_function(f"""() => {{
          if ({'true' if advance_test_clock else 'false'} && window.__fathomFakeTime !== null && window.__fathomFakeTime !== undefined) window.__advanceFathomTestClock(100);
          const debug = window.__fathomWalkerDebug?.read();
          if (!debug || !Number.isFinite(debug.cameraX) || !Number.isFinite(debug.cameraY) || !Number.isFinite(debug.cameraZ)) return false;
          const previous = window.__fathomCameraSettleProbe;
          const stable = previous && Math.hypot(debug.cameraX - previous.x, debug.cameraY - previous.y, debug.cameraZ - previous.z) < 0.03;
          window.__fathomCameraSettleProbe = {{ x: debug.cameraX, y: debug.cameraY, z: debug.cameraZ, samples: stable ? previous.samples + 1 : 0 }};
          return window.__fathomCameraSettleProbe.samples >= 4;
        }}""", timeout=15000, polling=100)
    except PlaywrightError as error:
        fail(f"{label} did not settle to a stable camera position: {error}.")


def advance_camera_to(page, target_m: float, label: str) -> None:
    """Advance the browser's deterministic clock until the altitude camera reaches its target."""
    for _ in range(150):
        page.evaluate("if (window.__fathomFakeTime !== null && window.__fathomFakeTime !== undefined) window.__advanceFathomTestClock(100)")
        page.wait_for_timeout(20)
        camera_y = float(page.evaluate("window.__fathomWalkerDebug.read().cameraY"))
        if abs(camera_y - target_m) < 0.5:
            return
    fail(f"{label} did not reach {target_m:.1f} m; camera stopped at {camera_y:.1f} m.")


def euclidean(a: list[float], b: list[float]) -> float:
    return sum((left - right) ** 2 for left, right in zip(a, b)) ** 0.5


def main() -> int:
    results: list[dict] = []
    launch_options = {"headless": True}
    if CHROME_BIN:
        launch_options["executable_path"] = CHROME_BIN
    launch_options["args"] = [
        "--enable-unsafe-webgpu",
        "--enable-features=Vulkan",
        "--use-vulkan",
        "--ignore-gpu-blocklist",
    ]

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(**launch_options)
        try:
            api_page = browser.new_page()
            cold_start = time.perf_counter()
            response = api_page.request.get(f"{BASE_URL}/api/worlds", timeout=60000)
            gallery_load_seconds = time.perf_counter() - cold_start
            if not response.ok:
                fail(f"Gallery API returned HTTP {response.status}.")
            worlds = response.json()["worlds"]
            if gallery_load_seconds > 2.0:
                fail(f"The stored gallery took {gallery_load_seconds:.2f}s to serve before seed verification completed.")
            seed_report_response = api_page.request.get(f"{BASE_URL}/api/dev/seed-report", timeout=180000)
            if not seed_report_response.ok:
                fail(f"The development seed report returned HTTP {seed_report_response.status}.")
            seed_report = seed_report_response.json()
            singapore_seed_report = next((entry for entry in seed_report.get("seeds", []) if entry.get("claim") == "Singapore generated 918,000 tonnes of plastic waste in 2024"), None)
            if not singapore_seed_report or singapore_seed_report.get("status") == "skipped":
                fail(f"The Singapore plastic seed did not publish: {singapore_seed_report}.")
            worlds_response = api_page.request.get(f"{BASE_URL}/api/worlds", timeout=60000)
            if not worlds_response.ok:
                fail(f"Gallery refresh after seeding returned HTTP {worlds_response.status}.")
            worlds = worlds_response.json()["worlds"]
            singapore_seed_slug = singapore_seed_report.get("slug") or choose_world(worlds, lambda world: world["quantity"]["dimension"] == "mass" and world["quantity"]["siValue"] == 918_000_000 and "Singapore" in world["quantity"]["scope"], "seeded Singapore plastic")
            singapore_seed_response = api_page.request.get(f"{BASE_URL}/api/worlds/{singapore_seed_slug}", timeout=60000)
            singapore_seed_spec = singapore_seed_response.json()["spec"]
            required_share_keys = {"bulk_density_kg_m3", "flow_period_s", "reference_population_people", "average_household_size", "semakau_area_m2"}
            sourced_keys = {item["key"] for item in singapore_seed_spec.get("assumptions", []) if singapore_seed_spec["sources"][item["sourceIndex"]].get("verified")}
            if not required_share_keys.issubset(sourced_keys):
                fail(f"Seeded Singapore plastic is missing verified rate/share assumptions: {sorted(required_share_keys - sourced_keys)}; report={singapore_seed_report}.")
            results.append({"check": "cold_gallery_and_verified_seed_report", "gallery_load_seconds": round(gallery_load_seconds, 3), "seed_status": singapore_seed_report["status"], "seeded_sg_slug": singapore_seed_slug, "verified_assumptions": sorted(required_share_keys)})
            legacy_slug = "w-1tkz7dt0hb962r"
            legacy_response = api_page.request.get(f"{BASE_URL}/api/worlds/{legacy_slug}", timeout=60000)
            if not legacy_response.ok or not legacy_response.json().get("supersededBy"):
                fail(f"The previously published Singapore plastic ID does not resolve through an alias: HTTP {legacy_response.status} {legacy_response.text()}.")
            legacy_page = browser.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
            try:
                legacy_page.goto(f"{BASE_URL}/w/{legacy_slug}", wait_until="domcontentloaded", timeout=30000)
                legacy_page.wait_for_function("location.pathname === '/w/' + document.querySelector('.world-id')?.innerText.split('/').at(-1)?.trim().toLowerCase()", timeout=30000)
                legacy_page.wait_for_function("location.pathname !== '/w/w-1tkz7dt0hb962r'", timeout=30000)
                if legacy_page.locator(".toast[role=status]").inner_text() != "This world was updated with new verified sources.":
                    fail("Opening an old world link did not show the source-update notice.")
                results.append({"check": "superseded_world_link_redirect", "old_id": legacy_slug, "new_id": legacy_page.locator(".world-id").inner_text().split("/")[-1].strip(), "notice": True})
            finally:
                legacy_page.close()
            source_fact_keys = [
                (world["quantity"]["siValue"], world["quantity"]["siUnit"], world["sources"][0]["url"].split("#", 1)[0].rstrip("/"))
                for world in worlds if world.get("sources")
            ]
            if len(source_fact_keys) != len(set(source_fact_keys)):
                fail("The gallery contains two cards with the same value, SI unit, and source URL.")
            published_wades = []
            for world in worlds:
                if world["quantity"]["dimension"] not in ("mass", "volume"):
                    continue
                response = api_page.request.get(f"{BASE_URL}/api/worlds/{world['id']}", timeout=60000)
                if not response.ok:
                    continue
                spec = response.json()["spec"]
                if spec["encoding"]["embodiment"]["mode"] != "wade":
                    continue
                slices = spec["encoding"]["embodiment"].get("timeSlices")
                if not slices or slices["unit"] != "day" or abs(spec["readout"]["counterPerMetre"] * slices["sliceSideM"] - 1) > 1e-6:
                    fail(f"Published wade world {world['id']} has a day counter that disagrees with its slice grid.")
                published_wades.append(world["id"])
            if not published_wades:
                fail("The published gallery has no wade worlds for the day-square property check.")
            results.append({"check": "gallery_identity_and_published_wade_day_squares", "gallery_world_count": len(worlds), "wade_worlds_checked": published_wades})

            nps_url = "https://home.nps.gov/grca/learn/management/statistics.htm"
            area_response = api_page.request.post(f"{BASE_URL}/api/parse", data={"input": f"Grand Canyon National Park covers 4,931 square kilometres {nps_url}"}, timeout=60000)
            if not area_response.ok or area_response.json().get("quantity", {}).get("value") != 4931:
                fail(f"The NPS table area was not verified: {area_response.json()}.")
            wrong_year = api_page.request.post(f"{BASE_URL}/api/parse", data={"input": f"4,919,163 visitors to Grand Canyon National Park in Arizona in 2023 {nps_url}"}, timeout=60000)
            if wrong_year.status != 422 or "2024" not in wrong_year.json().get("detail", ""):
                fail(f"The wrong-year check did not identify 2024: {wrong_year.json()}.")

            plastic_slugs = [singapore_seed_slug]
            plastic_specs = [singapore_seed_spec]
            worlds_response = api_page.request.get(f"{BASE_URL}/api/worlds", timeout=60000)
            worlds = worlds_response.json()["worlds"]
            if not any(world["id"] == plastic_slugs[0] for world in worlds):
                fail("The Singapore plastic world did not appear in the gallery.")
            global_ocean = next((world for world in worlds if world["quantity"]["value"] == 1700000 and any(source["url"].startswith("https://www.oecd.org/") for source in world["sources"])), None)
            if global_ocean is None:
                fail("The seeded global plastic world does not cite OECD's Global Plastics Outlook directly.")
            if not any(source["url"].startswith("https://ourworldindata.org/") and source.get("secondary") for source in global_ocean["sources"]):
                fail("The global plastic world's secondary OWID link is missing.")
            same_global_fact = [world for world in worlds if world["quantity"]["dimension"] == "mass" and world["quantity"]["siValue"] == global_ocean["quantity"]["siValue"] and re.search(r"\b2019\b", world["quantity"]["scope"])]
            if len(same_global_fact) != 1:
                fail(f"The global plastic value appears {len(same_global_fact)} times in the gallery.")
            gallery_page = browser.new_page(viewport={"width": 1280, "height": 800})
            try:
                gallery_page.goto(f"{BASE_URL}/gallery", wait_until="domcontentloaded", timeout=30000)
                title = gallery_page.get_by_role("heading", name="1.7 Mt — plastic waste reaching the ocean").first
                title.wait_for(timeout=20000)
                if gallery_page.get_by_role("heading", name="1.7 Mt — plastic waste reaching the ocean").count() != 1:
                    fail("The gallery displays duplicate global-plastic cards.")
                if not gallery_page.get_by_role("heading", name=re.compile(r"^1\.05 billion t\b")).count():
                    fail("The 1.05 billion-tonne food-waste world does not use the billion-tonne display.")
            finally:
                gallery_page.close()
            results.append({"check": "source_tables_and_plastic_builds", "area_km2": 4931, "wrong_year_message": wrong_year.json().get("detail"), "plastic_slugs": plastic_slugs})

            hunger_slug = choose_world(worlds, lambda world: world["quantity"]["value"] == 783_000_000, "hunger")
            hunger_response = api_page.request.get(f"{BASE_URL}/api/worlds/{hunger_slug}", timeout=60000)
            hunger_spec = hunger_response.json()["spec"]
            if hunger_spec["quantity"].get("quantityKind") != "stock" or hunger_spec["encoding"]["embodiment"].get("timeSlices"):
                fail("The hunger stock world still has daily time slices.")
            if "group of 3 figures" not in hunger_spec["encoding"]["scale"]["statement"]:
                fail("The grouped crowd scale does not describe the rendered figure cluster.")
            results.append({"check": "stock_and_grouped_people", "slug": hunger_slug, "quantity_kind": hunger_spec["quantity"]["quantityKind"], "time_slices": False, "group_statement": hunger_spec["encoding"]["scale"]["statement"]})

            crowd_page = browser.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
            crowd_errors: list[str] = []
            crowd_page.on("pageerror", lambda error: crowd_errors.append(str(error)))
            try:
                crowd_page.goto(f"{BASE_URL}/w/{hunger_slug}?renderer=webgl", wait_until="domcontentloaded", timeout=30000)
                crowd_page.get_by_role("button", name="Enter the world").click(timeout=20000)
                crowd_page.wait_for_function("document.querySelector('.render-chip')?.innerText.toLowerCase().includes('webgl')", timeout=30000)
                crowd_page.wait_for_function("window.__fathomWalkerDebug?.read().crowdClothingVariant === 'neutral-clothed-v1'", timeout=30000)
                scale = crowd_page.evaluate("window.__fathomWalkerDebug.read()")
                height_error = abs(scale["crowdHeightM"] - scale["avatarHeightM"]) / scale["avatarHeightM"]
                if height_error > 0.1:
                    fail(f"Crowd figures differ from the selected avatar height by {height_error:.1%}: {scale}.")
                if scale["crowdUsesQuaternius"] or scale["crowdClothingVariant"] != "neutral-clothed-v1" or scale["crowdVariantCount"] < 4:
                    fail(f"Crowd instances do not use all four clothed neutral variants: {scale}.")
                crowd_sides = verify_crowd_both_sides(crowd_page, "Hunger aisle")
                guided = crowd_page.get_by_role("button", name=re.compile("Guided rail"))
                if guided.count() and guided.get_attribute("aria-pressed") == "true":
                    guided.evaluate("element => element.click()")
                before = crowd_page.evaluate("window.__fathomWalkerDebug.read()")
                crowd_page.keyboard.down("d")
                crowd_page.wait_for_timeout(700)
                crowd_page.keyboard.up("d")
                after = crowd_page.evaluate("window.__fathomWalkerDebug.read()")
                if after["z"] <= before["z"] + 0.2:
                    fail(f"D did not move the avatar to camera-right: {before} -> {after}.")
                if not 1 / 3 <= after["screenX"] <= 2 / 3:
                    fail(f"The follow camera left the avatar outside the frame's middle third: {after}.")
                if crowd_errors:
                    fail(f"The crowd and camera check produced browser errors: {crowd_errors}.")
                results.append({"check": "clothed_crowd_both_sides_avatar_scale_and_camera_strafe", "avatar_height_m": scale["avatarHeightM"], "crowd_height_m": round(scale["crowdHeightM"], 3), "height_error": round(height_error, 4), "clothing_variant": scale["crowdClothingVariant"], "variant_count": scale["crowdVariantCount"], "both_sides": crowd_sides, "strafe_delta_z_m": round(after["z"] - before["z"], 3), "screen_x": round(after["screenX"], 3), "page_errors": crowd_errors})
            finally:
                crowd_page.close()

            wade_slug = choose_world(worlds, lambda world: world["quantity"]["dimension"] == "mass" and world["quantity"]["siValue"] == 790_000_000 and re.search(r"food waste", world["quantity"]["subject"], re.I), "Singapore food waste wade")
            wade_page = browser.new_page(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
            wade_page.add_init_script(TEST_CLOCK)
            wade_errors: list[str] = []
            wade_page.on("pageerror", lambda error: wade_errors.append(str(error)))
            try:
                wade_page.goto(f"{BASE_URL}/w/{wade_slug}?renderer=webgl", wait_until="domcontentloaded", timeout=30000)
                wade_page.get_by_role("button", name="Enter the world").click(timeout=20000)
                wade_page.wait_for_function("document.querySelector('.render-chip')?.innerText.toLowerCase().includes('webgl')", timeout=30000)
                wade_page.wait_for_function("window.__fathomAvatarDebug?.length > 0", timeout=30000)
                wade_page.get_by_role("button", name="Guided rail").evaluate("element => element.click()")
                wade_page.evaluate("window.__enableFathomTestClock()")
                distance = 0.0
                for _ in range(20):
                    wade_page.evaluate("window.__advanceFathomTestClock(500)")
                    wade_page.wait_for_timeout(16)
                    try:
                        distance = float(wade_page.locator(".hud-metric strong").first.inner_text().split()[0])
                    except ValueError:
                        distance = 0
                    if distance >= 12.5:
                        break
                if not 12.5 <= distance <= 14:
                    fail(f"The Singapore food-waste counter check only reached {distance:.1f} m.")
                food_spec_response = api_page.request.get(f"{BASE_URL}/api/worlds/{wade_slug}", timeout=60000)
                food_spec = food_spec_response.json()["spec"]
                day_side = food_spec["encoding"]["embodiment"]["timeSlices"]["sliceSideM"]
                food_counter_text = wade_page.locator(".counter-metric strong").inner_text()
                food_counter = float(food_counter_text.split()[0])
                if abs(food_counter - distance / day_side) > 0.01 or not 0.08 <= food_counter <= 0.11:
                    fail(f"At {distance:.1f} m, the Singapore food-waste day counter reads {food_counter_text}; expected about 0.09 days from a {day_side:.1f} m square.")
                wade_content = verify_wade_content(wade_page, "Singapore food waste")
                while distance < 20:
                    wade_page.evaluate("window.__advanceFathomTestClock(500)")
                    wade_page.wait_for_timeout(16)
                    distance = float(wade_page.locator(".hud-metric strong").first.inner_text().split()[0])
                if not 19 <= distance <= 22:
                    fail(f"The wade check only reached {distance:.1f} m, not the 20 m screenshot point.")
                first_hands = wade_page.evaluate("window.__fathomAvatarDebug[0].hands()")
                wade_page.evaluate("window.__advanceFathomTestClock(250)")
                wade_page.wait_for_timeout(16)
                second_hands = wade_page.evaluate("window.__fathomAvatarDebug[0].hands()")
                for side in ("left", "right"):
                    if euclidean(first_hands[side], second_hands[side]) <= 0.05:
                        fail(f"The imported {side} hand did not move between walking frames.")
                if first_hands["left"][1] >= first_hands["shoulders"][0] - 0.05 or first_hands["right"][1] >= first_hands["shoulders"][1] - 0.05:
                    fail(f"The imported avatar arms are still at shoulder height: {first_hands} -> {second_hands}.")
                if wade_errors:
                    fail(f"The wade scene produced browser errors: {wade_errors}")
                wade_page.get_by_role("button", name="Third person · V").click(timeout=5000)
                if not wade_page.get_by_role("button", name="First person · V").count():
                    fail("The first-person toggle did not update after the walk animation check.")
                wade_page.wait_for_timeout(120)
                camera = wade_page.evaluate("window.__fathomWalkerDebug.read()")
                if not 0.6 <= camera["eyeAboveSurfaceM"] <= 0.7:
                    fail(f"First-person eye height above the wade surface is {camera['eyeAboveSurfaceM']:.3f} m: {camera}.")
                results.append({"check": "wade_item_presence_flat_plane_and_eye_height", "slug": wade_slug, "distance_m": distance, "visible_items": wade_content["visible_items_within_5m"], "textured_material_coverage": round(wade_content["textured_material_coverage"], 3), "brightness_color_variance": round(wade_content["brightness_color_variance"], 2), "left_hand_delta_m": round(euclidean(first_hands["left"], second_hands["left"]), 3), "right_hand_delta_m": round(euclidean(first_hands["right"], second_hands["right"]), 3), "first_person_toggle": True, "eye_above_surface_m": round(camera["eyeAboveSurfaceM"], 3)})
            finally:
                wade_page.close()

            plastic_page = browser.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
            plastic_page.add_init_script(TEST_CLOCK)
            plastic_errors: list[str] = []
            plastic_page.on("pageerror", lambda error: plastic_errors.append(str(error)))
            try:
                plastic_page.goto(f"{BASE_URL}/w/{plastic_slugs[0]}?renderer=webgl", wait_until="domcontentloaded", timeout=30000)
                plastic_page.get_by_role("button", name="Enter the world").click(timeout=20000)
                plastic_page.wait_for_function("document.querySelector('.render-chip')?.innerText.toLowerCase().includes('webgl')", timeout=30000)
                guided = plastic_page.get_by_role("button", name=re.compile("Guided rail"))
                if guided.count() and guided.get_attribute("aria-pressed") != "true":
                    guided.evaluate("element => element.click()")
                plastic_page.evaluate("window.__enableFathomTestClock()")
                distance = 0.0
                for _ in range(30):
                    plastic_page.evaluate("window.__advanceFathomTestClock(500)")
                    plastic_page.wait_for_timeout(16)
                    distance = float(plastic_page.locator(".hud-metric strong").first.inner_text().split()[0])
                    if distance >= 14:
                        break
                if distance < 13:
                    fail(f"The plastic surface check only reached {distance:.1f} m.")
                plastic_content = verify_wade_content(plastic_page, "Singapore plastic waste")
                day_side = plastic_specs[0]["encoding"]["embodiment"]["timeSlices"]["sliceSideM"]
                early_count_text = plastic_page.locator(".counter-metric strong").inner_text()
                early_count = float(early_count_text.split()[0])
                if abs(early_count - distance / day_side) > 0.01:
                    fail(f"The days-passed HUD does not match day-square distance at {distance:.1f} m: {early_count_text}.")
                for _ in range(150):
                    if distance >= day_side:
                        break
                    plastic_page.evaluate("window.__advanceFathomTestClock(1000)")
                    plastic_page.wait_for_timeout(16)
                    distance = float(plastic_page.locator(".hud-metric strong").first.inner_text().split()[0])
                counter_text = plastic_page.locator(".counter-metric strong").inner_text()
                crossed_days = float(counter_text.split()[0])
                if distance < day_side or crossed_days < 1 or abs(crossed_days - distance / day_side) > 0.02:
                    fail(f"At the first day-square line, the HUD reads {counter_text} after {distance:.1f} m (line {day_side:.1f} m).")
                frames = 0
                while plastic_page.locator(".end-card").count() == 0 and frames < 24:
                    plastic_page.evaluate("window.__advanceFathomTestClock(15000)")
                    plastic_page.wait_for_timeout(16)
                    frames += 1
                if plastic_page.locator(".end-card").count() == 0:
                    fail("The Singapore plastic walk did not complete after crossing its first day line.")
                guess_result = plastic_page.locator(".guess-result strong").inner_text()
                if not re.search(r"The square width is [\d,.]+(?:\.\d+)? km", guess_result):
                    fail(f"The large wade-width guess did not use kilometres: {guess_result}.")
                if "The actual square width was 63.9× your estimate." not in guess_result:
                    fail(f"The walk estimate comparison uses the wrong direction: {guess_result}.")
                if "waist-deep through mixed plastic" not in plastic_page.locator(".transcript-world").inner_text():
                    fail("The plastic embodiment text keeps the kit ID word order instead of saying mixed plastic.")
                if "plastic mixed" in plastic_page.locator(".transcript-world").inner_text().lower():
                    fail("The plastic transcript still exposes the internal 'plastic mixed' kit ID.")
                reveal = plastic_page.locator(".drone-reveal img")
                if not reveal.count() or not reveal.evaluate("element => element.complete && element.naturalWidth > 0"):
                    fail("The Singapore plastic walk did not capture its completed reveal.")
                if plastic_errors:
                    fail(f"The plastic sea produced browser errors: {plastic_errors}.")
                results.append({"check": "plastic_surface_day_counter_and_kilometre_guess", "slug": plastic_slugs[0], "visible_items": plastic_content["visible_items_within_5m"], "textured_material_coverage": round(plastic_content["textured_material_coverage"], 3), "brightness_color_variance": round(plastic_content["brightness_color_variance"], 2), "distance_at_day_line_m": distance, "counter_at_day_line": counter_text, "early_counter_at_m": round(early_count, 3), "guess_result": guess_result, "completed_reveal": True, "page_errors": plastic_errors})
            finally:
                plastic_page.close()

            rate_page = browser.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
            rate_page.add_init_script(TEST_CLOCK)
            rate_errors: list[str] = []
            rate_page.on("pageerror", lambda error: rate_errors.append(str(error)))
            try:
                rate_page.goto(f"{BASE_URL}/w/{singapore_seed_slug}?renderer=webgl", wait_until="domcontentloaded", timeout=30000)
                rate_page.get_by_role("button", name="Stand and watch it arrive").wait_for(timeout=20000)
                share_panel = rate_page.locator(".personal-share")
                if not share_panel.is_visible():
                    fail("The seeded Singapore plastic threshold does not show its sourced person/household/national share panel.")
                capture_share = capture_golden(rate_page, "sg-plastic-share-panel", selector=".personal-share")
                # The visible step includes its number ("03 Singapore") in the accessible name.
                rate_page.get_by_role("button", name=re.compile(r"Singapore$")).click()
                rate_page.wait_for_function("""() => {
                  const figure = document.querySelector('.share-pile-figure');
                  const cube = figure?.querySelector('.share-cube')?.getBoundingClientRect().height || 0;
                  const person = figure?.querySelector('.share-person-mark')?.getBoundingClientRect().height || 0;
                  return cube / Math.max(person, 1) >= 100;
                }""", timeout=3000)
                share_scale = rate_page.locator(".share-pile-figure").evaluate("element => { const cube=element.querySelector('.share-cube').getBoundingClientRect(); const person=element.querySelector('.share-person-mark').getBoundingClientRect(); return {cube: cube.height, person: person.height}; }")
                if share_scale["cube"] / max(share_scale["person"], 1) < 100:
                    fail(f"The Singapore cube graphic does not preserve the national-to-human scale: {share_scale}.")
                rate_page.get_by_role("button", name="See this cube in the world").click()
                rate_page.get_by_role("dialog", name=re.compile(r"cube beside a person")).wait_for(timeout=10000)
                rate_page.wait_for_function("document.querySelector('.share-cube-preview canvas.walk-scene-canvas') !== null", timeout=30000)
                rate_page.wait_for_function("""() => {
                  const view = window.__fathomWalkerDebug?.read().shareCubePreview;
                  return view?.cameraPhase === 'person' && view.avatarVisible && view.avatarInFrustum && view.personLabelVisible
                    && view.avatarProjectedHeightPx >= 120 && view.cubeOpacity >= 0.7
                    && view.avatarScreenX > 0.02 && view.avatarScreenX < 0.98 && view.avatarScreenY > 0.02 && view.avatarScreenY < 0.98;
                }""", timeout=10000)
                if rate_page.locator(".share-cube-person-callout").inner_text().strip() != "1.72 m":
                    fail("The first cube-preview frame does not show the anchored 1.72 m label.")
                share_preview_person = rate_page.evaluate("window.__fathomWalkerDebug.read().shareCubePreview")
                rate_page.wait_for_function("window.__fathomWalkerDebug.read().shareCubePreview.cameraPhase === 'pullback'", timeout=4000)
                rate_page.wait_for_function("window.__fathomWalkerDebug.read().shareCubePreview.cameraPhase === 'whole'", timeout=10000)
                rate_page.wait_for_function("""() => {
                  const view = window.__fathomWalkerDebug?.read().shareCubePreview;
                  return view?.avatarInFrustum && view.personLabelVisible && view.cubeOpacity >= 0.7;
                }""", timeout=3000)
                share_preview_before = rate_page.evaluate("window.__fathomWalkerDebug.read().shareCubePreview")
                if share_preview_person["avatarProjectedHeightPx"] < 120:
                    fail(f"The first cube-preview view shows only a small person: {share_preview_person}.")
                if share_preview_person.get("textureRepeat", 0) < 1:
                    fail(f"The close cube wall does not repeat its plastic texture at person scale: {share_preview_person}.")
                if share_preview_person.get("textureResolution", 0) < 1024:
                    fail(f"The close cube wall does not use the detailed 1024 px plastic texture: {share_preview_person}.")
                preview_canvas = rate_page.locator(".share-cube-preview canvas.walk-scene-canvas")
                preview_box = preview_canvas.bounding_box()
                if not preview_box:
                    fail("The share cube preview canvas has no visible bounds.")
                rate_page.mouse.move(preview_box["x"] + preview_box["width"] / 2, preview_box["y"] + preview_box["height"] / 2)
                rate_page.mouse.down()
                rate_page.mouse.move(preview_box["x"] + preview_box["width"] / 2 + 70, preview_box["y"] + preview_box["height"] / 2 - 15, steps=4)
                rate_page.mouse.up()
                rate_page.wait_for_function("Math.abs(window.__fathomWalkerDebug.read().shareCubePreview.orbitYaw - " + str(share_preview_before["orbitYaw"]) + ") > 0.1", timeout=3000)
                share_preview_after = rate_page.evaluate("window.__fathomWalkerDebug.read().shareCubePreview")
                if not share_preview_after["personLabelVisible"]:
                    fail(f"The screen-anchored person label disappeared after orbit: {share_preview_after}.")
                rate_page.mouse.wheel(0, -250)
                rate_page.wait_for_function("window.__fathomWalkerDebug.read().shareCubePreview.zoom !== 1", timeout=3000)
                wheel_zoom = rate_page.evaluate("window.__fathomWalkerDebug.read().shareCubePreview.zoom")
                rate_page.evaluate("""() => {
                  const canvas = document.querySelector('.share-cube-preview canvas.walk-scene-canvas');
                  const makeTouch = (identifier, clientX) => new Touch({identifier, target: canvas, clientX, clientY: 300, screenX: clientX, screenY: 300, pageX: clientX, pageY: 300});
                  const start = [makeTouch(1, 300), makeTouch(2, 400)];
                  canvas.dispatchEvent(new TouchEvent('touchstart', {bubbles: true, cancelable: true, touches: start, targetTouches: start, changedTouches: start}));
                  const moved = [makeTouch(1, 250), makeTouch(2, 450)];
                  canvas.dispatchEvent(new TouchEvent('touchmove', {bubbles: true, cancelable: true, touches: moved, targetTouches: moved, changedTouches: moved}));
                  canvas.dispatchEvent(new TouchEvent('touchend', {bubbles: true, touches: [], targetTouches: [], changedTouches: moved}));
                }""")
                rate_page.wait_for_function("window.__fathomWalkerDebug.read().shareCubePreview.zoom !== " + str(wheel_zoom), timeout=3000)
                rate_page.get_by_role("button", name="Back to person").click()
                rate_page.wait_for_function("""() => {
                  const view = window.__fathomWalkerDebug?.read().shareCubePreview;
                  return view?.cameraPhase === 'person' && view.avatarProjectedHeightPx >= 120 && view.personLabelVisible;
                }""", timeout=3000)
                rate_page.get_by_role("button", name="Close cube view").click()
                rate_page.get_by_role("button", name="Stand and watch it arrive").click()
                rate_choice = rate_page.locator(".rate-time-choice")
                if not rate_choice.is_visible():
                    fail("The rate mode does not expose its real-time and ×60 controls.")
                if "How much plastic arrives" not in rate_page.locator(".threshold-copy > p").inner_text():
                    fail("Rate mode does not ask for an arrival-amount guess before the observation.")
                if "BEFORE YOU WATCH" not in rate_page.locator(".threshold-copy .eyebrow").inner_text():
                    fail("Rate mode still labels its estimate section as a walk.")
                capture_rate_control = capture_golden(rate_page, "sg-plastic-rate-control", selector=".threshold-entry")
                rate_page.locator("#guess-distance-number").fill("10000")
                rate_page.get_by_role("button", name=re.compile(r"Time-lapse · ×60")).click()
                # Start the deterministic clock at the button press so canvas setup
                # latency does not add hidden source minutes before the 15-second audit.
                rate_page.evaluate("window.__enableFathomTestClock()")
                rate_page.get_by_role("button", name="Start the 30-second arrival").click()
                rate_page.wait_for_function("document.querySelector('.rate-hud .scale-badge')?.innerText.includes('×60')", timeout=30000)
                badge = rate_page.locator(".rate-hud .scale-badge")
                badge_text = badge.inner_text()
                if "365.25-day Julian year" not in badge_text or "90 kg/m" not in badge_text or "1.4 m/s" not in badge_text:
                    fail(f"The rate HUD is missing the period/density citations or fixed walking speed: {badge_text}.")
                capture_rate_live = capture_golden(rate_page, "sg-plastic-rate-live", selector=".rate-hud")
                for _ in range(30):
                    rate_page.evaluate("window.__advanceFathomTestClock(500)")
                    rate_page.wait_for_timeout(16)
                rate_geometry = rate_page.evaluate("window.__fathomWalkerDebug.read().rateMaterial")
                if not rate_geometry:
                    fail("The ×60 scene does not expose its live rate-material geometry audit.")
                if rate_geometry["coastalBandCount"]:
                    fail(f"The floating coastal slab is still present in the Singapore rate scene: {rate_geometry}.")
                if rate_geometry["rateCoastalWaterCount"] != 1 or rate_geometry["rateSkylineBuildingCount"] != 22:
                    fail(f"The Singapore rate scene is missing its coastal water or skyline: {rate_geometry}.")
                if rate_geometry["rateSkylineDistanceM"] < 1_700:
                    fail(f"The Singapore rate skyline is still close to the mound instead of distant on the horizon: {rate_geometry}.")
                if rate_geometry["supportSurfaceCount"] != 1:
                    fail(f"The mid-run mound does not share one continuous support surface: {rate_geometry}.")
                if not 20 <= rate_geometry["cameraPitchDownDeg"] <= 30 or not rate_geometry["personHeightLabelVisible"]:
                    fail(f"The mid-run view is not low and human-scaled: {rate_geometry}.")
                volume_error = abs(rate_geometry["boundingBoxVolumeM3"] - rate_geometry["hudVolumeM3"]) / max(rate_geometry["hudVolumeM3"], 1e-9)
                if not rate_geometry["inFrustum"] or not rate_geometry["avatarInFrustum"]:
                    fail(f"The rate pile or full avatar is outside the camera frustum at 15 seconds: {rate_geometry}.")
                if volume_error > 0.05 or rate_geometry["visibleBatches"] < 15 or rate_geometry["visiblePlasticItems"] < 1_800:
                    fail(f"The 15-second ×60 pile does not match its HUD volume or visible plastic batches: {rate_geometry} (relative volume error {volume_error:.3%}).")
                rate_midrun_scene = capture_golden(rate_page, "sg-plastic-rate-midrun-scene", selector=".walk-stage")
                frames = 0
                while rate_page.locator(".end-card").count() == 0 and frames < 90:
                    rate_page.evaluate("window.__advanceFathomTestClock(500)")
                    rate_page.wait_for_timeout(16)
                    frames += 1
                if rate_page.locator(".end-card").count() == 0:
                    fail("The ×60 observation did not show its end card at the end of the 30-second window.")
                if "OBSERVATION COMPLETE" not in rate_page.locator(".drone-caption").inner_text() or rate_page.locator(".drone-reveal img").count():
                    fail("The observation-complete message was delayed until the pull-back image finished.")
                for _ in range(12):
                    if rate_page.locator(".drone-reveal img").count():
                        break
                    rate_page.evaluate("window.__advanceFathomTestClock(500)")
                    rate_page.wait_for_timeout(16)
                if not rate_page.locator(".drone-reveal img").count():
                    fail("The completed observation did not finish its background pull-back capture.")
                accumulated = rate_page.locator(".rate-end-readout strong").inner_text()
                if not re.search(r"52\.3\d? t", accumulated):
                    fail(f"The ×60 end card shows {accumulated}; expected about 52.4 t from 30 source minutes.")
                if "30 source minutes elapsed in 30 wall-clock seconds" not in rate_page.locator(".rate-end-readout").inner_text():
                    fail("The ×60 end card does not explain the 30 source-minute observation window.")
                end_label = rate_page.locator(".end-card-label").inner_text()
                guess_result = rate_page.locator(".guess-result strong").inner_text()
                if "OBSERVATION COMPLETE" not in end_label or "an 8.3 m cube" not in guess_result or "The actual amount was 5.24× your estimate." not in guess_result:
                    fail(f"The rate end card does not score the arrival estimate and cube equivalent: {end_label}; {guess_result}.")
                if not rate_page.get_by_role("button", name="Explore altitude").is_visible() or not rate_page.get_by_role("button", name="Now walk the full year").is_visible():
                    fail("The rate end card is missing its altitude or full-year next step.")
                if not rate_page.locator(".end-card .personal-share").is_visible():
                    fail("The Singapore plastics share panel is absent from the end card.")
                rate_page.get_by_role("button", name="Explore altitude").click()
                rate_page.locator(".altitude-scrubber").wait_for(timeout=10000)
                rate_page.wait_for_function("window.__fathomWalkerDebug?.read().altitudeContext?.yearFieldVisible === false", timeout=10000)
                try:
                    rate_page.wait_for_function("() => { const value=window.__fathomWalkerDebug?.read().rateMaterial?.cameraOutsidePileM; return value >= 2 && value <= 3; }", timeout=10000)
                except PlaywrightError as caught:
                    fail(f"The rate camera did not settle 2–3 m outside the pile: {rate_page.evaluate('window.__fathomWalkerDebug.read()')} ({caught}).")
                rate_geometry_low = rate_page.evaluate("window.__fathomWalkerDebug.read().rateMaterial")
                if abs(rate_geometry_low["cameraY"] - 1.7) > 0.2:
                    fail(f"The observation standing camera is not at 1.7 m: {rate_geometry_low}.")
                if not 2.0 <= rate_geometry_low["cameraOutsidePileM"] <= 3.0:
                    fail(f"The 1.7 m observation view does not begin 2–3 m outside its pile: {rate_geometry_low}.")
                if not rate_geometry_low["cameraOutsideRateBounds"]:
                    fail(f"The post-observation camera is inside the active pile's world bounding box: {rate_geometry_low}.")
                if not 7.5 <= rate_geometry_low["pileHeightM"] <= 8.5:
                    fail(f"The 30-minute observation pile is not stacked to about 8.3 m: {rate_geometry_low}.")
                if abs(rate_geometry_low["bottleHeightM"] - 0.195) > 0.01:
                    fail(f"A 500 ml bottle is not rendered at its sourced 0.195 m height: {rate_geometry_low}.")
                if not rate_geometry_low["fieldMaterialPresent"] or rate_geometry_low["itemsChecked"] < 1000:
                    fail(f"The observation altitude lacks the walk field's textured material or item placement audit: {rate_geometry_low}.")
                if rate_geometry_low["groundColor"] != "#c7b999" or not rate_geometry_low["groundMapPresent"]:
                    fail(f"The 1.7 m observation altitude is not using the Singapore sand ground: {rate_geometry_low}.")
                if rate_geometry_low["itemsOutsideBatch"] or rate_geometry_low["itemsWithoutHorizontalSupport"] or rate_geometry_low["maxSupportGapM"] > 0.05:
                    fail(f"One or more observed items float above their support, lack horizontal contact, or extend outside a batch: {rate_geometry_low}.")
                if rate_geometry_low["cameraCenterAimDot"] < 0.95:
                    fail(f"The 1.7 m observation camera is not aimed between the pile and human reference: {rate_geometry_low}.")
                if rate_geometry_low["supportSurfaceCount"] != 1 or not rate_geometry_low["avatarInFrustum"] or not rate_geometry_low["personHeightLabelVisible"]:
                    fail(f"The 1.7 m observation view is missing its shared support surface or visible human scale reference: {rate_geometry_low}.")
                if rate_geometry_low["pileShape"] != "elliptical-plastic-mound" or rate_geometry_low["pileRingBatchCounts"] != [6, 6, 6, 6, 6]:
                    fail(f"The observed material is not arranged as a continuous, expanding mound: {rate_geometry_low}.")
                if rate_geometry_low["batchesSupportedByGround"] != 30 or rate_geometry_low["batchesSupportedByPreviousLayer"] != 0 or rate_geometry_low["unsupportedBatches"]:
                    fail(f"One or more source-minute mound patches lack ground support: {rate_geometry_low}.")
                observation_altitude_low_golden = capture_golden(rate_page, "sg-plastic-observation-altitude-1p7m", selector=".walk-stage")
                observation_low_composition = verify_observation_sky(rate_page)
                helper_font = rate_page.locator(".altitude-extras > p").evaluate("element => parseFloat(getComputedStyle(element).fontSize)")
                if helper_font < 12:
                    fail(f"The altitude helper text computes to {helper_font:.1f}px; it must be at least 12px.")
                if rate_page.locator(".drone-caption").count():
                    fail("The completed-walk pull-back banner remains in the altitude view.")
                altitude_context_low = rate_page.evaluate("window.__fathomWalkerDebug.read().altitudeContext")
                if altitude_context_low["yearFieldVisible"]:
                    fail(f"The local 1.7 m observation view still has the full-year field over its sand ground: {altitude_context_low}.")
                rate_altitude_max = float(rate_page.evaluate("window.__fathomWalkerDebug.read().altitudeMaxM"))
                rate_page.locator("#altitude-slider").evaluate("(element, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, String(value)); element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true })); }", round(math.log(80 / 1.7) / math.log(rate_altitude_max / 1.7) * 1000))
                try:
                    rate_page.wait_for_function("window.__fathomWalkerDebug.read().rateMaterial?.altitudeMosaicActive === true", timeout=10000)
                except PlaywrightError as caught:
                    fail(f"The 80 m rate view did not switch to the high-altitude mosaic material: {rate_page.evaluate('window.__fathomWalkerDebug.read()')} ({caught}).")
                advance_camera_to(rate_page, 80, "post-observation 80 m view")
                rate_page.wait_for_function("window.__fathomWalkerDebug.read().altitudeContext?.yearFieldVisible === true", timeout=10000)
                rate_mosaic = rate_page.evaluate("window.__fathomWalkerDebug.read().rateMaterial")
                if abs(rate_mosaic["cameraY"] - 80) > 0.5:
                    fail(f"The observation altitude camera did not settle at 80 m: {rate_mosaic}.")
                if not rate_mosaic["fieldMaterialPresent"] or not rate_mosaic["fieldMipmapActive"]:
                    fail(f"The 80 m observation view dropped the walk field's texture/mipmap LOD: {rate_mosaic}.")
                observation_altitude_80_golden = capture_golden(rate_page, "sg-plastic-observation-altitude-80m", selector=".walk-stage")
                rate_page.locator("#altitude-slider").press("End")
                rate_page.wait_for_function("window.__fathomWalkerDebug.read().altitudeContext?.yearLabelVisible && window.__fathomWalkerDebug.read().altitudeContext?.observedPileMarkerVisible", timeout=15000)
                advance_camera_to(rate_page, rate_altitude_max, "post-observation full-extent view")
                altitude_context_full = rate_page.evaluate("window.__fathomWalkerDebug.read().altitudeContext")
                if not rate_page.get_by_role("heading", name=re.compile("observed pile with one year", re.I)).is_visible():
                    fail("The rate observation altitude view still describes only a walk edge.")
                if altitude_context_full["uncertaintyEdgeVisible"]:
                    fail(f"The old orange uncertainty edge remains visible in the altitude view: {altitude_context_full}.")
                labels = altitude_context_full["labelPositions"]
                year_label = next((item for item in labels if "One year, if gathered" in item["name"]), None)
                if not year_label or not 0.05 < year_label["screenX"] < 0.95 or not 0.05 < year_label["screenY"] < 0.95:
                    fail(f"The one-year field label is outside the full-extent view: {year_label}.")
                collision_labels = {
                    "observed": next((item for item in labels if "30-minute observed pile" in item["name"]), None),
                    "four_storey": next((item for item in labels if "4-storey height guide" in item["name"]), None),
                    "marina_bay_sands": next((item for item in labels if "Marina Bay Sands" in item["name"]), None),
                }
                if any(value is None for value in collision_labels.values()):
                    fail(f"The full-extent view is missing one of its observed-pile/height-guide labels: {collision_labels}.")
                for left, right in (("observed", "four_storey"), ("observed", "marina_bay_sands"), ("four_storey", "marina_bay_sands")):
                    a = collision_labels[left]; b = collision_labels[right]
                    if abs(a["screenX"] - b["screenX"]) < 0.13 and abs(a["screenY"] - b["screenY"]) < 0.05:
                        fail(f"Full-extent labels overlap: {left}={a}, {right}={b}.")
                for label in labels:
                    if not 0.04 < label["screenX"] < 0.96 or not 0.04 < label["screenY"] < 0.96:
                        fail(f"A full-extent label is clipped by the viewport edge: {label}.")
                    if label["screenX"] < 0.42 and label["screenY"] > 0.42:
                        fail(f"A full-extent label occupies the altitude panel's safe area: {label}.")
                rate_geometry_full = rate_page.evaluate("window.__fathomWalkerDebug.read().rateMaterial")
                if abs(rate_geometry_full["cameraY"] - rate_altitude_max) > max(10, rate_altitude_max * 0.01):
                    fail(f"The post-observation camera did not settle at full extent: {rate_geometry_full}.")
                if not rate_geometry_full["fieldMaterialPresent"] or not rate_geometry_full["fieldMipmapActive"]:
                    fail(f"The full-extent observation view dropped the plastic material field: {rate_geometry_full}.")
                observation_altitude_full_golden = capture_golden(rate_page, "sg-plastic-observation-altitude-full-extent", selector=".walk-stage")
                if rate_errors:
                    fail(f"The rate altitude and share preview produced browser errors: {rate_errors}.")
                results.append({"check": "sg_plastic_rate_time_lapse_share_and_post_observation_altitude", "slug": singapore_seed_slug, "share_panel_golden": capture_share, "share_scale": share_scale, "cube_preview": {"person_frame": share_preview_person, "whole_frame": share_preview_before, "after_drag": share_preview_after, "wheel_zoom": wheel_zoom}, "rate_control_golden": capture_rate_control, "rate_live_golden": capture_rate_live, "rate_midrun_scene_golden": rate_midrun_scene, "accumulated": accumulated, "rate_geometry_at_15s": rate_geometry, "rate_geometry_low_altitude": rate_geometry_low, "observation_low_composition": observation_low_composition, "rate_mosaic_at_80m": rate_mosaic, "rate_geometry_full_extent": rate_geometry_full, "observation_altitude_goldens": [observation_altitude_low_golden, observation_altitude_80_golden, observation_altitude_full_golden], "relative_volume_error": round(volume_error, 5), "frames": frames, "end_card_share": True, "period_density_and_speed_visible": True, "altitude_helper_font_px": helper_font, "altitude_context_low": altitude_context_low, "altitude_context_full": altitude_context_full, "label_clearance": collision_labels, "page_errors": rate_errors})
            finally:
                rate_page.close()

            altitude_page = browser.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
            altitude_page.add_init_script(TEST_CLOCK)
            altitude_errors: list[str] = []
            altitude_page.on("pageerror", lambda error: altitude_errors.append(str(error)))
            try:
                altitude_page.goto(f"{BASE_URL}/w/{singapore_seed_slug}?renderer=webgl", wait_until="domcontentloaded", timeout=30000)
                altitude_page.get_by_role("button", name="Enter the world").click(timeout=20000)
                altitude_page.wait_for_function("document.querySelector('.render-chip')?.innerText.toLowerCase().includes('webgl')", timeout=30000)
                altitude_page.get_by_role("button", name="Skip to reveal").click(timeout=10000)
                altitude_page.get_by_role("button", name="Explore altitude").click(timeout=10000)
                altitude_slider = altitude_page.locator("#altitude-slider")
                altitude_slider.wait_for(timeout=10000)
                altitude_page.wait_for_function("Math.abs(window.__fathomWalkerDebug.read().cameraY - 1.7) < 0.2", timeout=10000)
                wait_for_camera_stable(altitude_page, "1.7 m altitude view")
                altitude_low_golden = capture_golden(altitude_page, "sg-plastic-altitude-1p7m", selector=".walk-stage")
                altitude_page.get_by_role("button", name=re.compile(r"15\.3 m.*4-storey")).click(timeout=10000)
                altitude_page.wait_for_function("window.__fathomWalkerDebug.read().cameraY >= 15.1", timeout=10000)
                wait_for_camera_stable(altitude_page, "15.3 m altitude view")
                proxy_at_15 = altitude_page.evaluate("window.__fathomWalkerDebug.read().altitudeProxies")
                four_storey = next((proxy for proxy in proxy_at_15 or [] if abs(proxy["heightM"] - 15.3) < 0.1), None)
                if not four_storey or four_storey["visible"] or not four_storey["labelVisible"]:
                    fail(f"The 15.3 m guide should remain a height label until the camera is above 70% of it: {proxy_at_15}.")
                maximum_extent = max(
                    plastic_specs[0]["encoding"]["embodiment"].get("footprint", {}).get("widthM", 0),
                    plastic_specs[0]["encoding"]["embodiment"].get("footprint", {}).get("depthM", 0),
                    plastic_specs[0]["encoding"]["layout"]["pathLengthM"],
                    math.sqrt(next(item["value"] for item in plastic_specs[0]["assumptions"] if item["key"] == "semakau_area_m2")),
                )
                altitude_maximum_m = max(200, maximum_extent * 1.2)
                def set_altitude(target_m: float) -> None:
                    slider_value = round(math.log(target_m / 1.7) / math.log(altitude_maximum_m / 1.7) * 1000)
                    altitude_slider.evaluate("(element, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, String(value)); element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('change', { bubbles: true })); }", slider_value)
                    actual_m = round(1.7 * (altitude_maximum_m / 1.7) ** (slider_value / 1000), 1)
                    altitude_page.wait_for_function(f"document.querySelector('.altitude-hud strong')?.innerText.startsWith('{actual_m:.1f} m')", timeout=10000)
                    altitude_page.wait_for_function(f"Math.abs(window.__fathomWalkerDebug.read().cameraY - {actual_m}) < 0.5", timeout=10000)
                set_altitude(80)
                proxy_at_80 = altitude_page.evaluate("window.__fathomWalkerDebug.read().altitudeProxies")
                if not any(proxy["visible"] and proxy["inFrustum"] and 0.08 < proxy["screenX"] < 0.92 and 0.08 < proxy["screenY"] < 0.92 for proxy in proxy_at_80 or []):
                    fail(f"No height proxy is visible in the 80 m view: {proxy_at_80}.")
                altitude_page.get_by_role("button", name=re.compile(r"200 m.*Marina Bay Sands")).click(timeout=10000)
                altitude_page.wait_for_function("document.querySelector('.altitude-hud strong')?.innerText.startsWith('200.0 m')", timeout=10000)
                altitude_page.wait_for_function("window.__fathomWalkerDebug.read().cameraY > 199.5", timeout=10000)
                wait_for_camera_stable(altitude_page, "200 m altitude view")
                altitude_mid_golden = capture_golden(altitude_page, "sg-plastic-altitude-200m", selector=".walk-stage")
                proxy_at_200 = altitude_page.evaluate("window.__fathomWalkerDebug.read().altitudeProxies")
                if any(proxy["visible"] and proxy["heightM"] > 140.1 for proxy in proxy_at_200 or []):
                    fail(f"A landmark taller than 70% of the 200 m camera height remains visible: {proxy_at_200}.")
                set_altitude(300)
                proxy_at_300 = altitude_page.evaluate("window.__fathomWalkerDebug.read().altitudeProxies")
                if any(proxy["visible"] and proxy["heightM"] > 210.1 for proxy in proxy_at_300 or []) or not any(proxy["visible"] and proxy["inFrustum"] and 0.08 < proxy["screenX"] < 0.92 and 0.08 < proxy["screenY"] < 0.92 for proxy in proxy_at_300 or []):
                    fail(f"The 300 m view does not frame its shorter height proxies: {proxy_at_300}.")
                altitude_maximum = altitude_page.locator(".altitude-range-labels span").nth(1).inner_text()
                altitude_slider.focus()
                altitude_slider.press("End")
                altitude_page.wait_for_function("document.querySelector('.altitude-full-readout') !== null && document.querySelector('.altitude-full-readout').offsetParent !== null", timeout=10000)
                altitude_page.wait_for_function(f"window.__fathomWalkerDebug.read().cameraY > {altitude_maximum_m * 0.995}", timeout=10000)
                wait_for_camera_stable(altitude_page, "full-extent altitude view")
                full_text = altitude_page.locator(".altitude-full-readout").inner_text()
                if "Semakau Landfill" not in full_text or "whole field" not in altitude_page.locator(".altitude-landmark-status").inner_text().lower():
                    fail(f"The full-extent view does not explain the field and sourced Semakau comparison: {full_text}.")
                for label in altitude_page.evaluate("window.__fathomWalkerDebug.read().altitudeContext.labelPositions"):
                    if not 0.04 < label["screenX"] < 0.96 or not 0.04 < label["screenY"] < 0.96:
                        fail(f"A walk-mode full-extent label is clipped by the viewport edge: {label}.")
                    if label["screenX"] < 0.42 and label["screenY"] > 0.42:
                        fail(f"A walk-mode full-extent label occupies the altitude panel's safe area: {label}.")
                altitude_full_golden = capture_golden(altitude_page, "sg-plastic-altitude-full-extent", selector=".walk-stage")
                altitude_slider.focus()
                altitude_slider.press("Home")
                altitude_page.set_viewport_size({"width": 390, "height": 844})
                mobile_panel_height = altitude_page.locator(".altitude-scrubber").evaluate("element => element.getBoundingClientRect().height")
                if mobile_panel_height > 150:
                    fail(f"The collapsed mobile altitude panel is {mobile_panel_height:.0f}px tall; the field remains covered.")
                altitude_page.get_by_role("button", name="Height guides and notes").click()
                if not altitude_page.locator(".altitude-extras.mobile-open").is_visible():
                    fail("The collapsed mobile altitude panel cannot open its height guides and notes.")
                if altitude_errors:
                    fail(f"The altitude views produced browser errors: {altitude_errors}.")
                results.append({"check": "altitude_landmarks_full_extent_and_mobile_panel", "low_golden": altitude_low_golden, "mid_golden": altitude_mid_golden, "full_golden": altitude_full_golden, "full_extent_readout": full_text, "maximum_label": altitude_maximum, "mobile_collapsed_height_px": round(mobile_panel_height), "mobile_details_toggle": True, "page_errors": altitude_errors})
            finally:
                altitude_page.close()

            mobile_page = browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=1)
            try:
                mobile_page.goto(f"{BASE_URL}/w/{plastic_slugs[0]}", wait_until="domcontentloaded", timeout=30000)
                mobile_page.get_by_role("button", name="Enter the world").wait_for(timeout=20000)
                mobile_page.get_by_role("slider", name="YOUR ESTIMATE").wait_for(timeout=5000)
                results.append({"check": "mobile_threshold_layout", "viewport": "390x844", "enter_button": True})
            finally:
                mobile_page.close()

            count_worlds = [world for world in worlds if world["quantity"]["dimension"] == "count"]
            if not count_worlds:
                fail("The gallery has no count worlds to render.")
            for world in count_worlds:
                people = bool(re.search(r"people|person|population|resident|worker|student|visitor", world["quantity"]["subject"] + " " + world["quantity"]["unit"], re.I))
                page = browser.new_page(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
                page_errors: list[str] = []
                console_errors: list[str] = []
                page.on("pageerror", lambda error: page_errors.append(str(error)))
                page.on("console", lambda message: console_errors.append(message.text) if message.type in ("error", "warning") else None)
                try:
                    page.goto(f"{BASE_URL}/w/{world['id']}?renderer=webgl", wait_until="domcontentloaded", timeout=30000)
                    page.get_by_role("button", name="Enter the world").click(timeout=20000)
                    page.wait_for_function("document.querySelector('.render-chip')?.innerText.toLowerCase().includes('webgl')", timeout=30000)
                    page.wait_for_timeout(500)
                    coverage, size = marker_coverage(page, people)
                    minimum_coverage = 0.05 if people else 0.20
                    if coverage < minimum_coverage:
                        region = "crowd band" if people else "below the horizon"
                        fail(f"{world['id']} has only {coverage:.1%} marker pixels in the {region} (need {minimum_coverage:.0%}).")
                    if page_errors or any("instanced" in error.lower() or "drawElements" in error for error in console_errors):
                        fail(f"{world['id']} rendered with browser errors: {page_errors + console_errors}")
                    results.append({"check": "count_spawn_pixels", "slug": world["id"], "size": size, "marker_coverage": round(coverage, 4), "sample_region": "crowd_band" if people else "below_horizon", "page_errors": page_errors, "console_errors": console_errors})
                finally:
                    page.close()

            crowd_slug = hunger_slug
            hunger_altitude_page = browser.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
            hunger_altitude_errors: list[str] = []
            hunger_altitude_page.on("pageerror", lambda error: hunger_altitude_errors.append(str(error)))
            try:
                hunger_altitude = open_altitude_at(hunger_altitude_page, crowd_slug, 302)
                dots = hunger_altitude.get("crowdDots") or {}
                if not dots.get("visible") or not 251 <= dots.get("count", 0) <= 253 or dots.get("pixelSize", 0) < 6:
                    fail(f"The 302 m hunger view does not show about 252 legible, evenly spaced dots: {dots}.")
                coverage_x = (dots.get("maxX", 0) - dots.get("minX", 0)) / max(dots.get("fieldWidthM", 1), 1)
                coverage_z = (dots.get("maxZ", 0) - dots.get("minZ", 0)) / max(dots.get("fieldDepthM", 1), 1)
                if coverage_x < 0.9 or coverage_z < 0.9:
                    fail(f"Hunger dots cover less than 90% of their field: x={coverage_x:.1%}, z={coverage_z:.1%} ({dots}).")
                legend = hunger_altitude_page.locator(".altitude-dot-note").inner_text().strip()
                if legend != "● = 3.1 million people · 252 dots":
                    fail(f"The 302 m hunger view has an unclear dot legend: {legend}.")
                if any(proxy["visible"] and proxy["heightM"] > hunger_altitude["cameraY"] * 0.7 + 0.1 for proxy in hunger_altitude.get("altitudeProxies", [])):
                    fail(f"A hunger landmark taller than 70% of the camera height remains visible: {hunger_altitude.get('altitudeProxies')}.")
                if not any(proxy["labelVisible"] and proxy["heightM"] > hunger_altitude["cameraY"] for proxy in hunger_altitude.get("altitudeProxies", [])):
                    fail(f"Tall hunger landmarks are not shown as labels above the 70% geometry limit: {hunger_altitude.get('altitudeProxies')}.")
                pyramid = next((proxy for proxy in hunger_altitude.get("altitudeProxies", []) if abs(proxy["heightM"] - 138.5) < 0.1), None)
                if not pyramid or pyramid.get("shape") != "square-pyramid":
                    fail(f"The Great Pyramid proxy does not use a square-pyramid shape: {hunger_altitude.get('altitudeProxies')}.")
                if not pyramid.get("outline"):
                    fail(f"The Great Pyramid proxy does not render as a translucent outline: {hunger_altitude.get('altitudeProxies')}.")
                if hunger_altitude_errors:
                    fail(f"The hunger altitude view produced browser errors: {hunger_altitude_errors}.")
                results.append({"check": "hunger_altitude_dots_and_proxy_clearance", "slug": crowd_slug, "camera_height_m": round(hunger_altitude["cameraY"], 1), "crowd_dots": dots, "proxies": hunger_altitude.get("altitudeProxies"), "page_errors": hunger_altitude_errors})
            finally:
                hunger_altitude_page.close()

            all_response = api_page.request.get(f"{BASE_URL}/api/worlds", timeout=60000)
            if not all_response.ok:
                fail(f"Could not load the gallery for the altitude proxy checks: HTTP {all_response.status}.")
            all_worlds = all_response.json()["worlds"]
            canyon_summary = next((world for world in all_worlds if re.search(r"Grand Canyon", world.get("claim", ""), re.I)), None)
            if canyon_summary is None:
                fail("The local gallery has no Grand Canyon world for the high-altitude proxy check.")
            canyon_slug = canyon_summary["id"]
            canyon_spec_response = api_page.request.get(f"{BASE_URL}/api/worlds/{canyon_slug}", timeout=60000)
            canyon_spec = canyon_spec_response.json()["spec"]
            if canyon_spec["encoding"]["embodiment"]["environmentId"] != "canyon_rim":
                fail(f"The Grand Canyon altitude check selected a non-canyon world: {canyon_spec['encoding']['embodiment']['environmentId']}.")
            canyon_altitude_page = browser.new_page(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
            canyon_altitude_errors: list[str] = []
            canyon_altitude_page.on("pageerror", lambda error: canyon_altitude_errors.append(str(error)))
            try:
                canyon_altitude = open_altitude_at(canyon_altitude_page, canyon_slug, 302)
                if any(proxy["visible"] and proxy["heightM"] > canyon_altitude["cameraY"] * 0.7 + 0.1 for proxy in canyon_altitude.get("altitudeProxies", [])):
                    fail(f"A Grand Canyon landmark taller than 70% of the camera height remains visible: {canyon_altitude.get('altitudeProxies')}.")
                if not any(proxy["labelVisible"] and proxy["heightM"] > canyon_altitude["cameraY"] for proxy in canyon_altitude.get("altitudeProxies", [])):
                    fail(f"Tall Grand Canyon landmarks are not kept as labels above the camera: {canyon_altitude.get('altitudeProxies')}.")
                if canyon_altitude_errors:
                    fail(f"The Grand Canyon altitude view produced browser errors: {canyon_altitude_errors}.")
                results.append({"check": "grand_canyon_altitude_proxy_clearance", "slug": canyon_slug, "camera_height_m": round(canyon_altitude["cameraY"], 1), "proxies": canyon_altitude.get("altitudeProxies"), "page_errors": canyon_altitude_errors})
            finally:
                canyon_altitude_page.close()

            solid_world = next((world for world in all_worlds if world["quantity"]["value"] == 790_000 and world["quantity"]["dimension"] == "mass"), None)
            if solid_world is None:
                solid_world = next((world for world in all_worlds if world["quantity"]["dimension"] == "mass" and world["metaphor"] == "volume_solid"), None)
            if solid_world is None:
                fail("The gallery has no sourced solid world for the reveal test.")
            solid_slug = solid_world["id"]
            duration_slug = choose_world(all_worlds, lambda world: world["quantity"]["value"] == 6_000_000 and world["quantity"]["dimension"] == "duration", "duration")

            golden_worlds = [
                ("hunger", crowd_slug),
                ("food-wade", wade_slug),
                ("sg-plastic", plastic_slugs[0]),
                ("strata", duration_slug),
            ]
            for key, slug in golden_worlds:
                for requested_renderer in ("webgpu", "webgl"):
                    print(f"Running {key} {requested_renderer} golden walk…", file=sys.stderr, flush=True)
                    page = browser.new_page(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
                    page.add_init_script(TEST_CLOCK)
                    page_errors: list[str] = []
                    page.on("pageerror", lambda error: page_errors.append(str(error)))
                    try:
                        shots = run_golden_walk(page, slug, key, requested_renderer)
                        if page_errors:
                            fail(f"{key} {requested_renderer} golden walk produced page errors: {page_errors}.")
                        results.append({"check": "golden_spawn_15m_final_screenshots", "world": key, "slug": slug, "renderer": requested_renderer, "poses": shots, "page_errors": page_errors})
                    finally:
                        page.close()

            for slug in (crowd_slug, solid_slug, duration_slug):
                for requested_renderer in ("webgpu", "webgl"):
                    suffix = "?renderer=webgl" if requested_renderer == "webgl" else ""
                    page = browser.new_page(viewport={"width": 1280, "height": 720}, device_scale_factor=1)
                    page.add_init_script(TEST_CLOCK)
                    page_errors: list[str] = []
                    console_errors: list[str] = []
                    page.on("pageerror", lambda error: page_errors.append(str(error)))
                    page.on("console", lambda message: console_errors.append(message.text) if message.type in ("error", "warning") else None)
                    try:
                        response = page.goto(f"{BASE_URL}/w/{slug}{suffix}", wait_until="domcontentloaded", timeout=30000)
                        if not response or not response.ok:
                            fail(f"Could not open {slug} for the {requested_renderer} run.")
                        page.get_by_role("button", name="Enter the world").click(timeout=20000)
                        page.wait_for_function("""() => {
                          const mode = document.querySelector('.render-chip')?.innerText.toLowerCase() || '';
                          return mode.includes('webgpu') || mode.includes('webgl') || mode.includes('transcript');
                        }""", timeout=30000)
                        mode = page.locator(".render-chip").inner_text().lower()
                        if requested_renderer not in mode:
                            fail(f"{slug} requested {requested_renderer}, but the browser selected {mode}.")
                        rail = page.get_by_role("button", name="Guided rail")
                        if rail.count():
                            rail.evaluate("element => element.click()")
                        page.evaluate("window.__enableFathomTestClock()")
                        frames = 0
                        while page.locator(".end-card").count() == 0 and frames < 24:
                            page.evaluate("window.__advanceFathomTestClock(15000)")
                            page.wait_for_timeout(16)
                            frames += 1
                        if page.locator(".end-card").count() == 0:
                            fail(f"{slug} did not reach its end card.")
                        image = page.locator(".drone-reveal img")
                        if not image.count() or not image.evaluate("element => element.complete && element.naturalWidth > 0"):
                            fail(f"{slug} did not capture its pull-back reveal.")
                        if page_errors or console_errors:
                            fail(f"{slug} {requested_renderer} run reported browser errors: {page_errors + console_errors}")
                        results.append({"check": "completed_walk", "slug": slug, "renderer": mode.upper(), "frames": frames, "end_card": True, "reveal_capture": True, "page_errors": page_errors, "console_errors": console_errors})
                    finally:
                        page.close()

            print(json.dumps({"ok": True, "results": results}, indent=2))
            return 0
        except (AssertionError, PlaywrightError) as error:
            print(json.dumps({"ok": False, "error": str(error), "results": results}, indent=2), file=sys.stderr)
            return 1
        finally:
            browser.close()


if __name__ == "__main__":
    raise SystemExit(main())
