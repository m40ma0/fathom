#!/usr/bin/env python3
"""Touch-size browser pass for Fathom's rate, share, and altitude views.

Run with the local API and Vite server active: `python3 scripts/mobile_regression.py`.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright


BASE_URL = "http://localhost:5173"
WORLD_ID = "w-0ehpy4u0rikwwc"
TEST_CLOCK = """
(() => {
  const realNow = performance.now.bind(performance);
  window.__fathomFakeTime = null;
  Object.defineProperty(performance, 'now', { configurable: true, value: () => window.__fathomFakeTime === null ? realNow() : window.__fathomFakeTime });
  window.__enableFathomTestClock = () => { window.__fathomFakeTime = realNow(); };
  window.__advanceFathomTestClock = (ms) => { window.__fathomFakeTime += ms; };
})();
"""


def pinch(page, selector: str, ratio: float) -> None:
    page.locator(selector).evaluate("""(canvas, ratio) => {
      const rect = canvas.getBoundingClientRect();
      const y = rect.top + rect.height * 0.58;
      const mid = rect.left + rect.width * 0.58;
      const startHalf = Math.min(45, rect.width * 0.12);
      const endHalf = startHalf * ratio;
      const make = (identifier, x) => new Touch({ identifier, target: canvas, clientX: x, clientY: y, screenX: x, screenY: y, pageX: x, pageY: y });
      const start = [make(1, mid - startHalf), make(2, mid + startHalf)];
      canvas.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: start, targetTouches: start, changedTouches: start }));
      const moved = [make(1, mid - endHalf), make(2, mid + endHalf)];
      canvas.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: moved, targetTouches: moved, changedTouches: moved }));
      canvas.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], targetTouches: [], changedTouches: moved }));
    }""", ratio)


def main() -> int:
    errors: list[str] = []
    console_errors: list[str] = []
    launch_options = {"headless": True, "args": ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan", "--ignore-gpu-blocklist"]}
    chrome = Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    if chrome.exists():
        launch_options["executable_path"] = str(chrome)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(**launch_options)
        page = None
        stage = "launch"
        try:
            page = browser.new_page(viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True)
            page.add_init_script(TEST_CLOCK)
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("console", lambda message: console_errors.append(message.text) if message.type == "error" else None)
            page.goto(f"{BASE_URL}/w/{WORLD_ID}?renderer=webgl", wait_until="domcontentloaded", timeout=30000)
            stage = "open share panel"
            page.get_by_role("button", name="Stand and watch it arrive").wait_for(timeout=20000)

            if not page.locator(".personal-share").is_visible():
                raise AssertionError("The share panel is not visible in the mobile threshold view.")
            page.get_by_role("button", name=re.compile(r"Singapore$")).tap()
            page.get_by_role("button", name="See this cube in the world").tap()
            stage = "cube person frame"
            page.get_by_role("dialog", name=re.compile(r"cube beside a person")).wait_for(timeout=10000)
            page.wait_for_function("document.querySelector('.share-cube-preview canvas.walk-scene-canvas') !== null", timeout=30000)
            page.wait_for_function("""() => {
                  const view = window.__fathomWalkerDebug?.read().shareCubePreview;
                  return view?.cameraPhase === 'person' && view.avatarVisible && view.avatarInFrustum && view.personLabelVisible && view.avatarProjectedHeightPx >= 120;
            }""", timeout=12000)
            share_person = page.evaluate("window.__fathomWalkerDebug.read().shareCubePreview")
            overlay = page.locator(".share-cube-backdrop").bounding_box()
            close_button = page.get_by_role("button", name="Close cube view").bounding_box()
            if not overlay or overlay["x"] != 0 or overlay["y"] != 0 or overlay["width"] != 390 or overlay["height"] < 844:
                raise AssertionError(f"The cube dialog does not cover the full phone viewport above the header: {overlay}.")
            if not close_button or close_button["width"] < 44 or close_button["height"] < 44:
                raise AssertionError(f"The mobile cube close target is smaller than 44 by 44 px: {close_button}.")
            menu_button = page.locator(".menu-toggle").bounding_box()
            if menu_button:
                menu_hit = page.evaluate("([x, y]) => document.elementFromPoint(x, y)?.closest('.menu-toggle') !== null", [menu_button["x"] + menu_button["width"] / 2, menu_button["y"] + menu_button["height"] / 2])
                if menu_hit:
                    raise AssertionError("The site menu remains the hit target through the open cube dialog.")
            hint = page.locator(".share-cube-preview-controls span").inner_text()
            if "pinch to zoom" not in hint or "scroll" in hint:
                raise AssertionError(f"The touch cube hint is not touch-specific: {hint}.")
            preview_controls = page.locator(".share-cube-preview-controls").bounding_box()
            if not preview_controls or preview_controls["x"] < 0 or preview_controls["x"] + preview_controls["width"] > 390:
                raise AssertionError(f"Mobile cube controls are outside the 390 px viewport: {preview_controls}.")
            back_target = page.get_by_role("button", name="Back to person").bounding_box()
            if not back_target or back_target["width"] < 44 or back_target["height"] < 44:
                raise AssertionError(f"The mobile Back to person target is smaller than 44 by 44 px: {back_target}.")
            zoom_before = float(share_person["zoom"])
            pinch(page, ".share-cube-preview canvas.walk-scene-canvas", 1.7)
            stage = "cube pinch zoom"
            page.wait_for_function(f"window.__fathomWalkerDebug.read().shareCubePreview.zoom > {zoom_before}", timeout=5000)
            page.get_by_role("button", name="Back to person").tap()
            page.wait_for_function("""() => {
                  const view = window.__fathomWalkerDebug?.read().shareCubePreview;
                  return view?.cameraPhase === 'person' && view.avatarProjectedHeightPx >= 120 && view.personLabelVisible;
            }""", timeout=5000)
            page.screenshot(path="/tmp/fathom-round18-mobile-share-cube.png", full_page=False)
            page.get_by_role("button", name="Close cube view").tap()

            stage = "open rate mode"
            page.get_by_role("button", name="Stand and watch it arrive").tap()
            if not page.locator(".rate-time-choice").is_visible():
                raise AssertionError("The mobile rate controls did not open after selecting the observation mode.")
            page.locator("#guess-distance-number").fill("10000")
            page.get_by_role("button", name=re.compile(r"Time-lapse · ×60")).tap()
            if page.get_by_role("button", name=re.compile(r"Time-lapse · ×60")).get_attribute("aria-pressed") != "true":
                raise AssertionError("The mobile ×60 control did not stay selected.")
            page.evaluate("""() => {
              window.__mobileClickTrace = [];
              document.addEventListener('click', event => window.__mobileClickTrace.push({
                target: event.target?.closest('button')?.innerText || event.target?.className || event.target?.tagName,
                ms: performance.now()
              }), true);
            }""")
            page.evaluate("window.__enableFathomTestClock()")
            page.get_by_role("button", name="Start the 30-second arrival").tap()
            stage = "run rate observation"
            page.wait_for_function("document.querySelector('.rate-hud .scale-badge')?.innerText.includes('×60') || document.querySelector('.end-card') !== null", timeout=30000)
            if not page.locator(".rate-hud .scale-badge").count():
                raise AssertionError(f"The mobile rate scene ended before its rate HUD appeared: {page.locator('.end-card').inner_text()}.")
            about_button = page.get_by_role("button", name="ⓘ About this view")
            if not about_button.is_visible() or about_button.get_attribute("aria-expanded") != "false" or page.locator(".rate-explanation").count():
                raise AssertionError("The mobile rate explanation is not collapsed behind its About this view control.")
            if page.locator(".rate-average-metric").is_visible():
                average_style = page.locator(".rate-average-metric").evaluate("element => ({display:getComputedStyle(element).display, rect:(() => { const r=element.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height}; })(), media:matchMedia('(max-width: 720px)').matches, stage:element.closest('.walk-stage')?.className, page:element.closest('main')?.className})")
                raise AssertionError(f"The mobile rate HUD still shows the average-arrival column: {average_style}.")
            about_box = about_button.bounding_box()
            if not about_box or about_box["width"] < 44 or about_box["height"] < 44:
                raise AssertionError(f"The mobile rate explanation toggle has a small touch target: {about_box}.")
            time_label_size = page.locator(".rate-time-metric > span").evaluate("element => parseFloat(getComputedStyle(element).fontSize)")
            count_label_size = page.locator(".rate-counter-metric > span").evaluate("element => parseFloat(getComputedStyle(element).fontSize)")
            if time_label_size < 11 or count_label_size < 11:
                raise AssertionError(f"The mobile rate HUD labels are too small: {time_label_size}px and {count_label_size}px.")
            if "of" not in page.locator(".rate-time-metric strong").inner_text() or "arrived" not in page.locator(".rate-counter-metric strong").inner_text():
                raise AssertionError("The mobile rate HUD does not show the arrival and source-time values as separate rows.")
            toolbar_targets = page.locator(".canvas-controls .control-pill:visible").evaluate_all("elements => elements.map(element => { const rect=element.getBoundingClientRect(); return {width:rect.width,height:rect.height}; })")
            if any(target["width"] < 44 or target["height"] < 44 for target in toolbar_targets):
                raise AssertionError(f"One or more mobile world toolbar controls are below 44 by 44 px: {toolbar_targets}.")
            for _ in range(30):
                page.evaluate("window.__advanceFathomTestClock(500)")
                page.wait_for_timeout(16)
            live = page.evaluate("window.__fathomWalkerDebug.read().rateMaterial")
            if not live or not live["avatarInFrustum"] or not live["personHeightLabelVisible"]:
                raise AssertionError(f"The mobile rate scene lost the person or 1.72 m marker: {live}.")
            if not 0.08 < live["avatarScreenX"] < 0.92:
                raise AssertionError(f"The mobile rate person is clipped at a screen edge: {live}.")
            if not 20 <= live["cameraPitchDownDeg"] <= 30:
                raise AssertionError(f"The mobile rate camera is too high or steep: {live}.")
            if live["rateCoastalWaterCount"] != 1 or live["rateSkylineBuildingCount"] != 22 or live["rateSkylineDistanceM"] < 850:
                raise AssertionError(f"The mobile rate scene is missing its coast: {live}.")
            if page.evaluate("document.documentElement.scrollWidth") > 390:
                raise AssertionError("The live rate mode creates horizontal page overflow at 390 px.")
            page.screenshot(path="/tmp/fathom-round18-mobile-rate-midrun.png", full_page=False)

            for _ in range(90):
                if page.locator(".end-card").count():
                    break
                page.evaluate("window.__advanceFathomTestClock(500)")
                page.wait_for_timeout(16)
            page.get_by_role("button", name="Explore altitude").tap(timeout=10000)
            stage = "observation altitude"
            page.locator(".altitude-scrubber").wait_for(timeout=10000)
            page.wait_for_function("""() => {
              const view = window.__fathomWalkerDebug?.read().rateMaterial;
              return view?.cameraY <= 1.9 && view.avatarInFrustum && view.personHeightLabelVisible;
            }""", timeout=15000)
            low = page.evaluate("window.__fathomWalkerDebug.read().rateMaterial")
            if not 2 <= low["cameraOutsidePileM"] <= 3 or not low["cameraOutsideRateBounds"]:
                raise AssertionError(f"The mobile observation camera is not outside the mound: {low}.")
            if low["groundColor"] != "#c7b999" or not low["groundMapPresent"]:
                raise AssertionError(f"The mobile observation altitude ground is not using the sand surface: {low}.")
            context = page.evaluate("window.__fathomWalkerDebug.read().altitudeContext")
            if context["yearFieldVisible"]:
                raise AssertionError("The local 1.7 m observation view still has the full-year material field covering its sand ground.")
            if not 0.08 < low["avatarScreenX"] < 0.92:
                raise AssertionError(f"The 1.72 m person is clipped at a mobile screen edge: {low}.")
            person_callout = page.locator(".share-cube-person-callout").bounding_box()
            if not person_callout or person_callout["x"] < 0 or person_callout["x"] + person_callout["width"] > 390:
                raise AssertionError(f"The 1.72 m height label is clipped at 390 px: {person_callout}.")
            scrubber = page.locator(".altitude-scrubber").bounding_box()
            if not scrubber or scrubber["x"] < 0 or scrubber["x"] + scrubber["width"] > 390:
                raise AssertionError(f"The mobile altitude controls are outside the viewport: {scrubber}.")
            if page.evaluate("document.documentElement.scrollWidth") > 390:
                raise AssertionError("The observation altitude view creates horizontal page overflow at 390 px.")
            page.screenshot(path="/tmp/fathom-round18-mobile-observation-1p7m.png", full_page=False)
            stage = "touch altitude slider out"
            slider = page.locator("#altitude-slider")
            slider_box = slider.bounding_box()
            if not slider_box:
                raise AssertionError("The mobile altitude slider has no visible bounds.")
            page.touchscreen.tap(slider_box["x"] + slider_box["width"] * 0.82, slider_box["y"] + slider_box["height"] / 2)
            for _ in range(100):
                page.evaluate("window.__advanceFathomTestClock(100)")
                page.wait_for_timeout(16)
                if page.evaluate("window.__fathomWalkerDebug.read().rateMaterial.cameraY > 2.5"):
                    break
            if page.evaluate("window.__fathomWalkerDebug.read().rateMaterial.cameraY") <= 2.5:
                raise AssertionError("Touching the altitude slider did not raise the observation camera.")
            stage = "touch altitude slider back"
            slider_box = slider.bounding_box()
            page.touchscreen.tap(slider_box["x"] + slider_box["width"] * 0.02, slider_box["y"] + slider_box["height"] / 2)
            for _ in range(100):
                page.evaluate("window.__advanceFathomTestClock(100)")
                page.wait_for_timeout(16)
                if page.evaluate("window.__fathomWalkerDebug.read().rateMaterial.cameraY <= 2"):
                    break
            if page.evaluate("window.__fathomWalkerDebug.read().rateMaterial.cameraY") > 2:
                raise AssertionError("Touching the altitude slider did not return to the low observation view.")

            if errors:
                raise AssertionError(f"Browser page errors: {errors}.")
            if console_errors:
                raise AssertionError(f"Browser console errors: {console_errors}.")
            print(json.dumps({"ok": True, "viewport": "390x844", "cube": share_person, "rate_midrun": live, "observation_1p7m": low, "page_errors": errors, "console_errors": console_errors, "screenshots": ["/tmp/fathom-round18-mobile-share-cube.png", "/tmp/fathom-round18-mobile-rate-midrun.png", "/tmp/fathom-round18-mobile-observation-1p7m.png"]}, indent=2))
            page.close()
            return 0
        except (AssertionError, PlaywrightError) as error:
            state = page.evaluate("""() => ({url: location.href, debug: window.__fathomWalkerDebug?.read(), buttons: [...document.querySelectorAll('button')].map(button => button.innerText).slice(-12), endCard: document.querySelector('.end-card')?.innerText, canvasError: document.querySelector('.canvas-error')?.innerText, appClasses: document.querySelector('main')?.className, clicks: window.__mobileClickTrace})""") if page else None
            print(json.dumps({"ok": False, "stage": stage, "error": str(error), "state": state, "page_errors": errors, "console_errors": console_errors}, indent=2), file=sys.stderr)
            return 1
        finally:
            browser.close()


if __name__ == "__main__":
    raise SystemExit(main())
