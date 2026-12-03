# Town: Roblox-style story shots in Blender

The animation half of the "In this town" videos: blocky R6 characters on a
blocky street, built, animated and rendered by Python in headless Blender.
The trend's originator works the same way (Claude driving Blender).
Captions and the voice go on afterwards (planned: in the Remotion project
next door, over the rendered frames).

```bash
cd social/town
./render.sh shots/test_01.py --stills 30,120,190 --scale 50   # quick PNGs in out/test_01/stills/
./render.sh shots/test_01.py --save                            # out/test_01/test_01.mp4 (+ .blend to scrub)
```

Needs Blender 5.1 at `/Applications/Blender.app` (or set `$BLENDER`) and
ffmpeg. On an M4, EEVEE takes about 1.5 seconds a frame at 1080x1920, so an
8-second shot takes under 10 minutes and a two-minute film about an hour.
Frames are JPEGs, deleted once the MP4 is made (`--keep-frames` keeps them).
`out/` is gitignored.

## How it's put together

- `lib/kit.py`: colours (sRGB, converted for you), plastic materials, boxes,
  cylinders, low-poly balls, gable roofs. One Blender unit is one stud.
- `lib/rig.py`: `R6`, the classic six-part character at Roblox's real
  proportions. Limbs hang from empties at the joints, so a pose is a set of
  joint rotations, keyed every frame with `hero.key(frame, {...})`. Call
  `hero.finish()` after the last key.
- `lib/face.py`: the face, drawn in code as masks (eyes open and shut, smile,
  small and big open mouth) and switched with `hero.key_face(frame, blink=,
  mouth=0|1|2)`. A new face is new masks; the material stays.
- `lib/motion.py`: motion as pure functions of time. The walk is the R6
  Animate script's single sine (9 rad/s), squared off a little the way R6's
  speed-capped joints move. `mouth_track` is a placeholder lip flap until a
  voice track drives the mouth.
- `lib/town.py`: the street set (houses both sides, road, sidewalks with
  slab seams, trees, lamps).
- `lib/stage.py`: render settings, the sky and sun, cameras that look at a
  target empty, hard cuts (`stage.cut(frame, cam)`), and the command line.
- `lib/actor.py`: `Actor`, an R6 plus a timeline (walk, turn, sit, stand,
  place, and gestures: point, laugh, clap, nod, shake, raise_hand, hold_up,
  type, phone, drink, dance, cheer...). Every pose is replayed from the
  start state, so it is a pure function of the frame. `actor.bake(ranges)`
  keys only the frames its set is on screen.
- `lib/sets.py`: the interiors (hallway, kitchen, bedroom, water lab,
  district office, map table, board room, news studio), each on its own
  patch of the world 400 studs apart, plus props (trophy, fountain, sample
  bottle, phone, cooler, chair, table) and 3D lettering.
- `lib/voxel.py`: `Mascot`, the app's pixel mascots (Talon, Poise, Beaker)
  as voxel toys, one mesh per sprite frame, played at the sprite's own fps.
  `scripts/export_sprites.mjs` refreshes `sprites/*.json` from the app.
- `lib/stage.py` also has `Lighting` (day and night, keyed per cut) and
  `CameraRig` (one camera for a whole film, baked every frame).
- `stories/<number>-<slug>/`: a whole film. `story.json` holds the beats,
  their frames, the app-screen inserts and the overlays (shared with the
  Remotion assembly in `src/videos/`); `build.py` stages every beat.
- `shots/`: one file per shot. `test_01.py` exercises everything: an aerial
  down the street, a walk-in that stops and turns to camera, and a talking
  close-up with a gesture and blinks.

## The look

Roblox Studio with Future lighting: one crisp sun shadow, a bright gradient
sky, SmoothPlastic colours under the Standard view transform (Filmic and AgX
wash Roblox colours out). Blender 5 keeps keys in layered actions and ignores
the interpolation preference for keys added from Python, which is why
`set_interpolation` exists.

## A story film

```bash
./render.sh stories/003-the-transcript/build.py --stills 400,1600 --scale 25 --samples 8   # check beats
./render.sh stories/003-the-transcript/build.py --samples 24 --skip "715,840;..."           # the film
```

`--skip` takes the frames an app-screen insert covers (they render black,
instantly). The MP4 goes to `out/story003/`; copy it to
`social/public/town/story003.mp4` and render `Story003` in Remotion for
captions, tags, inserts and the end card.

Portrait framing is narrow: at 15 studs a 50 degree camera sees about 8
studs across, so keep everyone in a shot within that, and never point a
camera at a room's open side.

## Next

- Swap the code-built R6 for exported avatars (Studio's Rig Builder, then
  export). Their meshes go under the same joints and every animation still
  works.
- Mouths that follow the recorded voice (today `Actor.talk` flaps on a
  seeded pattern), and re-timing `story.json` beats to the take.
