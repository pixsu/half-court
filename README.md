# Half Court

A 1v1 street basketball game for the browser, on desktop and phones. Easy to pick up: move and shoot. Dribble moves add depth.

**Play it: https://pixsu.github.io/half-court/**

**Status:** Beta. Full 1v1 games against a CPU with steals, blocks, contested shots, five dribble moves, dunks and layups, a player you can customize, five maps, and a shoot-around practice mode. Full games online against a friend, too.

## Rules (street 1v1)

- 1 point inside the arc, 2 points beyond it. **First to 11, win by 2.**
- **Make it, take it:** score and you keep the ball.
- **Check ball** at the top of the key to start every possession.
- **Clear the ball:** after a defensive rebound inside the arc, dribble out past the arc before you can shoot.
- **12-second shot clock.** Run it out and the other side gets the ball.

## Controls

| | Desktop | Phone |
|---|---|---|
| Move | WASD / arrow keys | Drag anywhere on the left half (the stick follows your thumb) |
| Shoot | Hold Space (or Enter, or the left mouse button), release in the green | Hold anywhere on the right half, release in the green |
| Dunk / layup | Shoot while running at the rim. Keep holding to hang on the rim; let a layup go in the green | The same. The button reads DUNK or LAYUP |
| Crossover | J (left) / L (right), or quickly reverse direction (A↔D) | Flick left / right on the SHOOT side, or flick the stick the other way |
| Behind the back | Shift + J / L | Flick diagonally down |
| Hesitation | I | Flick up |
| Step-back | K | Flick down |
| Spin | Shift + I (goes the way you're steering) | Quick half circle (clockwise goes right) |
| Practice defender (shoot-around) | G or the DEFENDER button | DEFENDER button |
| Steal (on defense) | Tap Space | Tap **STEAL** |
| Block (on defense) | Press Space when the **!** shows | Tap **BLOCK** when the **!** shows |
| Show / hide the controls | H | **SHOW CONTROLS** in the settings |
| Pause / menu | Esc or the II button | II button |
| Menus | Arrow keys + Enter, Esc to go back | Tap |

**On-screen controls:** a small guide shows the keys (or touch gestures) while you play, and only the ones that work right now: attacking, defending or chasing a loose ball. The one to press this instant lights up, like DUNK! near the rim or BLOCK IT NOW! on the **!**. Hide it with H or **SHOW CONTROLS** in the settings. Code in `src/ui/guide.ts`.

The CPU comes in three levels (Easy, Normal, Hard). They change its shot timing, how fast it reacts on defense, its speed, how often it takes 2s, and how often and how well it steals, blocks and crosses over.

## Dribble moves

| Move | Best when | Energy |
|---|---|---|
| Crossover | The defender is moving the other way | 20 |
| Behind the back | They're reaching for the steal (almost impossible to strip) | 18 |
| Hesitation | You're at full speed | 16 |
| Step-back | They're backing up. Hold the shoot button during it to go straight into the jumper | 26 |
| Spin | They're right on your body | 28 |

- **Biting:** a defender who bites leans the wrong way for a moment. Using a move at its best time makes the bite longer, and up close it can drop them (**ANKLES!**).
- **Combos:** a different move within 0.4 s of the last one builds a combo, up to ×3. Combos bite longer and break more ankles. A move pressed near the end of the current one is remembered.
- **Energy:** the bar at your feet. Run out and moves come out slow, fool nobody, and leave you slower and easier to steal from until you recover. The quick-reversal crossover never drains you into that.
- **The CPU learns:** every repeat of a move makes it likelier to read it (**READ IT**) and go for the ball. That fades over time, so mix it up.
- **CPU moves:** Easy only crosses over, Normal adds behind the back and hesitations, Hard uses all five and shoots off step-backs.
- **Practice:** turn on the defender in shoot-around. They guard you and contest shots but never steal or block.
- The moves are defined in `src/player/moves.ts`, and flick recognition is in `src/input/flick.ts`.

## At the rim

The shoot button picks the finish from what you're doing (`finishFor` in `src/game/game.ts`):

- **Dunk:** running at the rim from within 2.9 m with a clear path and 45 energy. One-handed, two-handed, or a 360 straight out of a spin. Always goes in unless it's blocked, and it's worth 1 point.
- **Layup:** the same press when you're slower, low on energy, guarded, or right beside the backboard. It has a faster meter and a bigger green.
- **Jump shot:** standing still, moving away from the rim, or farther out.
- **Blocks:** a defender in the air in front of the rim can knock a dunk or layup out of your hand. The ball drops near the blocker, who gets first chance at it.
- **Posterized:** jump too late at a dunk and you can end up on the floor.
- **Fatigue:** after a dunk you start the next possession on 40 energy.
- **The CPU adapts:** keep driving and it drops back, bites less on moves and stops gambling for steals. Jumpers and step-backs bring it back out. The CPU dunks too, mostly on Hard.
- Flight paths are in `src/player/finish.ts`. They bend around to the front of the rim so nobody goes through the backboard.

## On phones

- Portrait and landscape both work. In landscape the HUD compacts, and the camera aims a little higher so the rim stays clear of the scoreboard.
- The whole right half of the screen is the action button, so a thumb that misses the drawn button still shoots or flicks. A second finger there is ignored. While you dribble, a touch waits 90 ms to see if it's a flick before the shot starts.
- Vibration on perfect releases, makes, steals, blocks, ankle-breakers, shot-clock violations and the final result. This works on Android only, because iOS Safari has no vibration API. Turn it off in the menu.
- **FULLSCREEN** in the menu, where the browser supports it (Android Chrome; not iPhone Safari).
- Switching apps or tabs pauses the game.
- If the game runs below about 40 fps for 3 seconds, it lowers the resolution, then turns off shadows.

## Menus and settings

- **Title:** 1v1 or shoot-around, CPU level, your record against that level, how-to-play and settings.
- **Pause:** resume, restart, how-to-play, settings, quit. The game camera holds its view behind it.
- **Results:** a box score for both sides (field goals, 2-pointers, dunks, steals, blocks) with the leader in each row highlighted, your record, and tags like FIRST WIN ON HARD!, win streaks, biggest win and SHUTOUT!
- **How to play:** six illustrated pages (the game, shooting, at the rim, defense, dribble moves, beating your defender). Flip with the arrows, the dots, a swipe or ←/→. Phones get touch wording.
- **Settings:** sound and music volume, screen shake and on-screen controls on/off, and on phones left-handed controls, vibration and fullscreen.
- Settings (`hc-settings`), records (`hc-records`) and CPU level (`hc-difficulty`) are saved in the browser's localStorage.

## Play a friend

- **PLAY A FRIEND** gives you a link. Your friend opens it, taps JOIN, and you're on the same court, each with your own look and name. Both of you need the page open.
- **A real game:** the same rules as against the CPU, with steals, blocks, contests, ankle-breakers and the shot clock. A coin flip decides who gets the ball first.
- **REMATCH** starts when you've both pressed it, and the loser gets the ball. The results count games won. Games against friends don't touch your record against the CPU.
- Your own moves and shots happen on your device right away, so the green window feels the same as offline. Your friend sees them a moment later. The delay is under the score.
- **If the line drops**, or your friend refreshes the page, they rejoin and the score carries on. If the host closes or refreshes the page, that game is over and needs a new link.
- **If someone leaves the page** (a call, another app), the game waits for them. Opening the menu doesn't stop the game.
- **How it connects:** PeerJS's free service introduces the two browsers, then they talk directly (WebRTC), falling back to PeerJS's free relay when a network blocks that. A direct connection means each device can see the other's IP address, so share links with people you know.
- **Who decides what:** whoever has the ball decides what happens to it, and the host decides loose balls, check-ups and the official score (`src/net/`). A steal or block is judged on the defender's screen, so it counts if you got there on yours, unless the ball was already gone when word arrives.
- **Delay and blocks:** a blocked shot hangs at your hand for an instant while the other side confirms it. Online dunks fly slower for both players so there's time to see them, but on a slow connection they're still hard to block unless you jump early.
- Everything that arrives is checked before it's used (`parse` in `src/net/protocol.ts`). Raise `VERSION` there whenever the messages change.

## My player

Open **MY PLAYER** from the title or pause menu. Drag the model to turn it.

- **Face:** 8 skin tones, 10 hairstyles, 8 hair colors, 3 beards.
- **Uniform:** jersey, trim and shorts colors, number 0-99.
- **Gear:** headband, caps or beanie, shades or goggles, arm sleeves, gear and shoe colors.
- **Names:** yours and your rival's, up to 10 characters. They show on the jerseys, scoreboard, pop-ups and results. Left blank, you are YOU and the CPU is MILO (easy), DEUCE (normal) or KINGPIN (hard). RANDOM and RESET on this tab change only the names. Saved as `hc-names`; code in `src/player/names.ts`.
- **RANDOM** rolls a whole look, **RESET** goes back to the original.
- Looks are cosmetic only. If your jersey is too close to the CPU's blue, the CPU switches to red. The scoreboard uses the jersey colors.
- The spectators use the same hairstyles.
- The look is saved as `hc-look` in localStorage. Choices and shapes are in `src/player/look.ts`, the screen is `src/ui/locker.ts`.

## Maps

Open **MAPS** from the title or pause menu. The court behind the menu changes as you pick.

- **The Cage:** the original street court at sunset.
- **Sunset Beach:** sand, palms, a lifeguard tower and surf that rolls in.
- **Rooftop:** city at night, a neon sign, string lights.
- **The Gym:** hardwood and full stands that jump on big plays.
- **Winter Park:** falling snow, pines, a cabin and a snowman.

Maps are scenery only: the lines, hoop, ball physics and CPU are the same everywhere. Each has its own lighting and background sounds (surf and gulls, wind, crowd murmur). The choice is saved as `hc-map` in localStorage.

To add a map, write a `build` function and an entry in `src/world/maps.ts`, then give it sounds in `PLACES` in `src/audio/music.ts`. Shared pieces (fence, trees, buildings) are in `src/world/mapParts.ts`; `src/world/batch.ts` merges props into one mesh so they stay cheap to draw.

## Juice

- **Impact:** screen shake and a split-second freeze (hit-stop) on blocks, steals and ankle-breakers, a lighter shake on hard rim hits, and dust puffs on crossovers, landings and hard bounces.
- **Dunks:** the rim bends, the whole hoop rocks, the camera pushes in, and time slows for posterizers, 360s and game winners.
- **Game winner:** if the shot will win the game, time slows as it reaches the rim.
- **Celebrations:** the scorer cheers or fist-pumps. At the end the winner celebrates, the loser drops their hands to their knees, and confetti rains if you won.
- **Crowd:** five locals by the fence watch the ball. They cheer your buckets, groan at the CPU's, and "ooh" at in-and-outs, blocks and ankle-breakers.
- **Heat:** two makes in a row shows HEATING UP. Three is ON FIRE: the player burns, makes explode in flames at the rim, and the beat's hats get busier.
- **Sound:** an original lo-fi boom-bap loop and a city ambience bed (traffic, the odd bird), all generated live. Turn the music off in the menu.

## Defense

On defense, the shoot button turns into the defense button.

- **Steal:** a quick tap swipes at the dribble. Get close and reach for the ball side. Stealing from someone driving at full speed, or right after their crossover, rarely works, and a whiff leaves you slow for a moment. A poked ball goes loose, and whoever lost it can't grab it back for half a second.
- **Block:** a **!** pops up over the CPU the moment it goes up for a shot. Press then and you leap at the shooter right away. Your hands have to meet the ball just after it leaves their hands, so be within a step, between them and the rim. Holding the button before the shot loads the jump, and letting go takes off.
- **Contests:** standing close and in front of a shooter shrinks their green window live, by up to about half. The meter turns red when you're contested. The CPU does the same to you, and a hand in its face also throws off its release (`rattle` in `src/ai/ai.ts`).
- **Rebounds:** if you're between the CPU and the rim when it shoots, it's boxed out: it gets stuck behind you for a moment after the miss (`boxedOut` in `src/ai/ai.ts`) and you reach a little further for the ball.

## How shooting works

- Holding fills the meter. Release inside the **green window** for a perfect swish.
- Early releases come out flat and short. Late releases come out high and long.
- The green window **shrinks with distance**. Beyond the arc a shot is worth 2, inside it's worth 1.
- Make 3 in a row to go **ON FIRE**, which widens the green window until you miss.
- Each result is decided at release (`src/shot/shot.ts`), then a matching flight is scripted: swish, rim-in, in-and-out, front rim, back rim, off the board or airball.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173, also on your LAN for phone testing
npm run build      # outputs dist/, static files, about 200 KB gzipped, plus 23 KB when you play a friend
```

Every push to `main` builds the game and publishes it to GitHub Pages (`.github/workflows/deploy.yml`).

## Layout

```
src/
  main.ts        renderer, menu, camera, frame loop
  game/          match rules: possessions, check, clear, shot clock, scoring, steals, blocks, contests
  ai/            CPU opponent: offense, defense, steals/blocks/crossovers, rebounds, difficulty
  config.ts      court dimensions, rules, helpers
  shot/          meter timing, outcome, scripted trajectories
  ball/          ball states, loose-ball physics, fire trail
  player/        blocky player model and procedural animation
  world/         court, hoop and net, fence, city, crowd, generated textures
  net/           online: connection, invite codes, messages and checks
  fx/            particles: dust, confetti, sparks, flames
  input/         keyboard, mouse, touch stick and button
  audio/         generated sound effects, music and ambience (Web Audio, no files)
  ui/            HUD, shot meter, popups, menu screens
  settings.ts    saved player settings
  records.ts     saved win/loss records and highlights
```

Everything visual and audio is generated in code. The only dependencies are Three.js and PeerJS (online play).

## Roadmap

1. ~~Shoot-around~~
2. ~~1v1 loop: AI opponent, possessions, rebounds, first to 11~~
3. ~~Defense: steals, blocks, contested shots, crossover~~
4. ~~Phone polish~~
5. ~~Juice: more sounds, celebrations~~
6. ~~Menus, difficulty, how-to-play~~
7. ~~Dribble moves: skill-stick flicks, energy, combos~~
8. ~~Dunks and layups~~
9. ~~Character customization~~
10. ~~Maps~~
11. ~~Names~~
12. ~~Online 1v1 with a friend~~
13. Beta (live, gathering feedback)
