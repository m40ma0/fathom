#!/usr/bin/env python3
"""Extract only Quaternius Idle_Loop and Walk_Loop animation data from the CC0 standard GLB."""

from __future__ import annotations

import argparse
import json
import struct
import zipfile
from pathlib import Path


PACK_MEMBER = "Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb"
CLIP_NAMES = {"Idle_Loop", "Walk_Loop"}


def read_glb(data: bytes) -> tuple[dict, bytes]:
    if data[:4] != b"glTF":
        raise ValueError("The source is not a GLB file.")
    offset = 12
    document = None
    binary = b""
    while offset < len(data):
        length, kind = struct.unpack_from("<I4s", data, offset)
        offset += 8
        chunk = data[offset : offset + length]
        offset += length
        if kind == b"JSON":
            document = json.loads(chunk)
        elif kind == b"BIN\0":
            binary = chunk
    if document is None:
        raise ValueError("The source GLB has no JSON chunk.")
    return document, binary


def pack_glb(document: dict, binary: bytes) -> bytes:
    json_chunk = json.dumps(document, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    json_chunk += b" " * ((4 - len(json_chunk) % 4) % 4)
    binary += b"\0" * ((4 - len(binary) % 4) % 4)
    chunks = struct.pack("<I4s", len(json_chunk), b"JSON") + json_chunk
    if binary:
        chunks += struct.pack("<I4s", len(binary), b"BIN\0") + binary
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks


def extract(source_zip: Path, output: Path) -> None:
    with zipfile.ZipFile(source_zip) as archive:
        source_document, source_binary = read_glb(archive.read(PACK_MEMBER))

    selected = [animation for animation in source_document["animations"] if animation.get("name") in CLIP_NAMES]
    if {animation.get("name") for animation in selected} != CLIP_NAMES:
        raise ValueError("The Quaternius source pack is missing the expected walk or idle clip.")

    animations = []
    accessor_ids: set[int] = set()
    for animation in selected:
        samplers = []
        channels = []
        for channel in animation["channels"]:
            node = source_document["nodes"][channel["target"]["node"]]
            path = channel["target"]["path"]
            # The movement controller owns translation. Keep the source's in-place
            # body motion and remove only the root-motion channel and static scales.
            if path == "scale" or (node.get("name", "").lower() == "root" and path == "translation"):
                continue
            source_sampler = animation["samplers"][channel["sampler"]]
            sampler = dict(source_sampler)
            sampler["input"] = int(source_sampler["input"])
            sampler["output"] = int(source_sampler["output"])
            accessor_ids.update((sampler["input"], sampler["output"]))
            samplers.append(sampler)
            channels.append({"sampler": len(samplers) - 1, "target": dict(channel["target"])})
        animations.append({"name": animation["name"], "samplers": samplers, "channels": channels})

    old_accessors = source_document["accessors"]
    view_ids = {old_accessors[index]["bufferView"] for index in accessor_ids if "bufferView" in old_accessors[index]}
    old_views = source_document["bufferViews"]
    new_binary = bytearray()
    view_map: dict[int, int] = {}
    new_views = []
    for old_index in sorted(view_ids):
        old_view = old_views[old_index]
        new_binary.extend(b"\0" * ((4 - len(new_binary) % 4) % 4))
        new_view = dict(old_view)
        start = old_view.get("byteOffset", 0)
        new_view["byteOffset"] = len(new_binary)
        new_binary.extend(source_binary[start : start + old_view["byteLength"]])
        view_map[old_index] = len(new_views)
        new_views.append(new_view)

    accessor_map = {old_index: new_index for new_index, old_index in enumerate(sorted(accessor_ids))}
    new_accessors = []
    for old_index in sorted(accessor_ids):
        accessor = dict(old_accessors[old_index])
        if "bufferView" in accessor:
            accessor["bufferView"] = view_map[accessor["bufferView"]]
        new_accessors.append(accessor)
    for animation in animations:
        for sampler in animation["samplers"]:
            sampler["input"] = accessor_map[sampler["input"]]
            sampler["output"] = accessor_map[sampler["output"]]

    nodes = []
    for source_node in source_document["nodes"]:
        node = dict(source_node)
        for key in ("mesh", "skin", "camera", "weights"):
            node.pop(key, None)
        nodes.append(node)
    skins = [{"name": skin.get("name", "Humanoid"), "joints": skin["joints"]} for skin in source_document.get("skins", [])]
    document = {
        "asset": source_document["asset"],
        "scene": source_document.get("scene", 0),
        "scenes": source_document["scenes"],
        "nodes": nodes,
        "skins": skins,
        "animations": animations,
        "accessors": new_accessors,
        "bufferViews": new_views,
        "buffers": [{"byteLength": len(new_binary)}],
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(pack_glb(document, bytes(new_binary)))
    print(f"Wrote {output} ({output.stat().st_size:,} bytes; {len(animations)} clips)")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source_zip", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    extract(args.source_zip, args.output)


if __name__ == "__main__":
    main()
