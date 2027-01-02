"""Renders one battery of the image format benchmark. Run by make-images.ts:
blender --background --factory-startup --python render.py -- <spec.json> <out.png>
One unit is 100 px, and the camera is orthographic, so positions are in px of the finished image. Codes are drawn at 1.35 times their panel size."""
import json
import math
import random
import sys

import bpy

spec_path, out_path = sys.argv[sys.argv.index("--") + 1:]
with open(spec_path) as file:
    spec = json.load(file)
battery = spec["battery"]
random.seed(spec["seed"])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def linear(color):
    channels = [int(color[at:at + 2], 16) / 255 for at in (1, 3, 5)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels] + [1]


def material(name, color, roughness=0.6, bumpy=False):
    made = bpy.data.materials.new(name)
    made.use_nodes = True
    nodes, links = made.node_tree.nodes, made.node_tree.links
    shader = nodes["Principled BSDF"]
    shader.inputs["Base Color"].default_value = linear(color)
    shader.inputs["Roughness"].default_value = roughness
    if bumpy:
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 9
        noise.inputs["Detail"].default_value = 12
        ramp = nodes.new("ShaderNodeValToRGB")
        dark = [channel * 0.72 for channel in linear(color)[:3]] + [1]
        ramp.color_ramp.elements[0].color = dark
        ramp.color_ramp.elements[1].color = linear(color)
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.35
        links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        links.new(ramp.outputs["Color"], shader.inputs["Base Color"])
        links.new(noise.outputs["Fac"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    return made


# Letters of Blender's own font are smaller than those of Helvetica at the same size, and noise hides the smallest.
TEXT_SCALE = 1.35
INK = material("ink", "#16181c")
BOARD = material("board", ["#e6dfd0", "#d5dde4", "#e0d8dc"][spec["turn"]], 0.8)
WALL = material("wall", ["#8b8375", "#6f7d86", "#87766f"][spec["turn"]], 0.9, bumpy=True)
PROP = material("prop", ["#a8572f", "#3f7f78", "#7a5aa0"][spec["turn"]], 0.35)
METAL = material("metal", "#b9bcc2", 0.25)
METAL.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 1


def place(px, py):
    return (px - 784) / 100, (490 - py) / 100


def box(px, py, width, height, z, depth, use):
    x, y = place(px + width / 2, py + height / 2)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, y, z))
    made = bpy.context.object
    made.scale = (width / 100, height / 100, depth)
    made.data.materials.append(use)
    return made


def write(text, px, py, size, z):
    x, y = place(px, py)
    curve = bpy.data.curves.new("text", "FONT")
    curve.body = text
    curve.size = size / 100
    made = bpy.data.objects.new("text", curve)
    made.location = (x, y, z)
    curve.materials.append(INK)
    scene.collection.objects.link(made)


def bar(x1, y1, x2, y2, z, thick, use):
    length = math.hypot(x2 - x1, y2 - y1)
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=thick / 2, depth=length, location=((x1 + x2) / 2, (y1 + y2) / 2, z))
    made = bpy.context.object
    made.rotation_euler = (math.pi / 2, 0, math.atan2(y2 - y1, x2 - x1) - math.pi / 2)
    made.data.materials.append(use)


box(-300, -300, 2168, 1580, -0.6, 0.1, WALL)
for at, panel in enumerate(battery["panels"]):
    left, top = 40 + (at % 2) * 400, 30 + (at // 2) * 350
    box(left, top, 370, 320, 0, 0.12, BOARD)
    write(panel["title"], left + 18, top + 32, 20, 0.065)
    for row, item in enumerate(panel["rows"]):
        write(f'{item["key"]}   {item["code"]}', left + 24, top + 80 + row * 40, panel["size"] * TEXT_SCALE, 0.065)

lines = battery["lines"]
box(860, 30, 670, 250, 0, 0.12, BOARD)
for at, label in enumerate(lines["labels"]):
    py = 56 + at * 28
    write(label, 876, py + 6, 20, 0.065)
    x1, y = place(906, py)
    x2, _ = place(1510, py)
    gap = 906 + 120 + (at * 97) % 360
    if label == lines["odd"]:
        bar(x1, y, place(gap, py)[0], y, 0.1, 0.014, INK)
        bar(place(gap + 6, py)[0], y, x2, y, 0.1, 0.014, INK)
    else:
        bar(x1, y, x2, y, 0.1, 0.014, INK)

hatches = battery["hatches"]
box(860, 300, 670, 190, 0, 0.12, BOARD)
for at, label in enumerate(hatches["labels"]):
    px, py = 880 + (at % 4) * 162, 314 + (at // 4) * 88
    write(label, px, py + 18, 20, 0.065)
    for step in range(13):
        a, b = px + 26 + step * 6, px + 26 + step * 6 + 34
        x1, y1 = place(a, py + 70 if label != hatches["odd"] else py + 4)
        x2, y2 = place(b, py + 4 if label != hatches["odd"] else py + 70)
        bar(x1, y1, x2, y2, 0.08, 0.014, INK)

swatches = battery["swatches"]
base, other = material("base", swatches["base"], 0.7), material("other", swatches["other"], 0.7)
for at, label in enumerate(swatches["labels"]):
    px, py = 900 + at * 84, 560
    x, y = place(px, py)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=0.34, location=(x, y, 0.1))
    bpy.ops.object.shade_smooth()
    bpy.context.object.data.materials.append(other if label == swatches["odd"] else base)
    box(px - 14, py + 44, 28, 26, 0.2, 0.04, BOARD)
    write(label, px - 7, py + 64, 20, 0.23)

rings = battery["rings"]
ring_base, ring_other = material("ring base", rings["base"], 0.5), material("ring other", rings["other"], 0.5)
box(860, 660, 670, 70, 0, 0.12, BOARD)
for at, label in enumerate(rings["labels"]):
    px, py = 890 + at * 82, 695
    write(label, px - 14, py + 7, 20, 0.065)
    x, y = place(px + 20, py)
    bpy.ops.mesh.primitive_torus_add(major_radius=0.07, minor_radius=0.014, location=(x, y, 0.09))
    bpy.context.object.data.materials.append(ring_other if label == rings["odd"] else ring_base)

for at in range(11):
    x, y = place(90 + at * 140, 860 + random.randint(-20, 20))
    shape = at % 4
    turn = [random.uniform(0, math.pi) for _ in range(3)]
    if shape == 0:
        bpy.ops.mesh.primitive_monkey_add(size=0.9, location=(x, y, 0.3), rotation=(-0.3, turn[1] * 0.3, 0))
    elif shape == 1:
        bpy.ops.mesh.primitive_cube_add(size=0.62, location=(x, y, 0.2), rotation=turn)
    elif shape == 2:
        bpy.ops.mesh.primitive_torus_add(major_radius=0.36, minor_radius=0.12, location=(x, y, 0.2), rotation=turn)
    else:
        bpy.ops.mesh.primitive_cone_add(radius1=0.4, depth=0.9, location=(x, y, 0.2), rotation=turn)
    bpy.context.object.data.materials.append(METAL if at % 3 == 2 else PROP)

for location, energy, size in (((-5, 5, 9), 900, 3), ((7, 2, 8), 420, 2)):
    bpy.ops.object.light_add(type="AREA", location=location)
    light = bpy.context.object
    light.data.energy, light.data.size = energy, size
    direction = -light.location
    light.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
world = bpy.data.worlds.new("world")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.5, 0.55, 0.65, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.5
scene.world = world

bpy.ops.object.camera_add(location=(0, 0, 12))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
scene.camera.data.ortho_scale = 15.68
scene.render.engine = "CYCLES"
preferences = bpy.context.preferences.addons["cycles"].preferences
for backend in ("METAL", "OPTIX", "CUDA"):
    try:
        preferences.compute_device_type = backend
    except TypeError:
        continue
    preferences.get_devices()
    for device in preferences.devices:
        device.use = device.type == backend
    scene.cycles.device = "GPU"
    break
scene.cycles.samples = spec["samples"]
scene.cycles.use_adaptive_sampling = False
scene.cycles.use_denoising = spec["denoise"]
scene.cycles.seed = spec["seed"]
scene.render.resolution_x, scene.render.resolution_y = 1568, 980
scene.view_settings.view_transform = "Standard"
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.filepath = out_path
bpy.ops.render.render(write_still=True)
