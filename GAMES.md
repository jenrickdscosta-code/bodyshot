# Game plan: your body is the player

Core tech (built): room-code pairing, live video, on-device body tracking, head/body/limb hits.

## The games

| # | Game | Players | How it plays | New tech needed | Effort |
|---|------|---------|--------------|-----------------|--------|
| 1 | **Duel** (built) | 2, anywhere | Tap your rival's body; they dodge by physically moving | none | done |
| 2 | **Laser Tag** (built, basic) | 2, same place | Phones are blasters; aim the back camera | none | done |
| 3 | **High Noon** | 2 | Hands by your hips, wait for "DRAW!", raise finger-gun first. No tapping at all | wrist tracking | small |
| 4 | **Shield Wall** | 2 | Cross your arms to block, raise one arm to throw a fireball, duck under theirs | pose gestures | small |
| 5 | **Zombie Door** | 1-4 co-op | Zombies overlaid on your room; punch near ones, finger-gun far ones | AR sprites, sync | medium |
| 6 | **Colour Splat** | 2-8 | Paint shots stick to the rival's body; most coverage after 60s wins | body segmentation | medium |
| 7 | **Bounty Hunt** | 4-10, IRL | Everyone gets a secret target; photo-tag them without being tagged | player ID (shirt colour or printed marker), lobby server | medium |
| 8 | **Capture the Base** | 4-12, IRL | Teams shoot printed markers to take control points | markers, game server | large |

## Build order
1. **Make Duel fun:** sounds, hit effects, best of 3, cover (boxes on screen you must physically move behind).
2. **High Noon and Shield Wall:** the best fit for "my body is the controller", and both reuse the tracking already there.
3. **Zombie Door:** gives solo players a reason to stay.
4. **Team IRL games:** needs a real server that keeps score, plus telling players apart.

## Limits to design around
- One camera can't judge depth well, so reward left/right movement and ducking.
- Network lag: the shooter decides a hit from what they see, so dodges can feel late.
- Laser Tag matches each player's selfie face on-device so bystanders are ignored. Players whose faces are turned away or hidden in low light won't lock until their face is visible (a lock holds briefly for ~1.8s after they turn).
- The game trusts both players' browsers, so it can be cheated. Fine with friends; ranked play needs a server.
- Use phones, never realistic toy guns in public. Get consent before filming, and don't allow strangers to match on video without reporting and age controls.
