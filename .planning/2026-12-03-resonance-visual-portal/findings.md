# Findings & Decisions

## Requirements
- Add an original project transition portal and visual FX to Ether Resonance. Keep the existing project license unchanged; independently implement from feature-level ideas, with no copied Jas Black source or assets.
- Portal links to actual projects: Ether Resonance experience, Image Lab, k8s-sim GitHub repo, web-console GitHub repo.
- Add live visual effects to the Resonance WebGL scene: CRT curvature/scanlines, RGB split, grain/noise, glitch, edge glow; user-adjustable and local.

## Research Findings
- jas.black public page uses sparse Films / Tools / About / Contact navigation, a hero still, tool cards; its tools are local/browser-side.
- Existing projects verified locally: /root/ether-resonance, /root/k8s-sim (origin eraseredraw/k8s-sim), /root/web-console (origin eraseredraw/web-console). RVYA static site also already has a Resonance landing page in /root/rvya-site.
- Existing Resonance has RGB shift and ASCII post passes, with RGB shift before ASCII. CRT FX should be a configurable ShaderPass before ASCII.
- Working tree already has broad local, uncommitted Image Lab/security/dependency changes from this conversation; preserve them.
- JasBlack/code-painter, JasBlack/fault and JasBlack/growth-midi-visualiser LICENSE files are MIT with Commons Clause. They permit use, modification and distribution with notices, but prohibit selling the software or products/services whose value derives substantially from it without written permission. Ether Resonance currently has an MIT-only root LICENSE; copied code must retain its specific third-party license and attribution, and must not be silently represented as MIT-only.

## Technical Decisions
| Decision | Rationale |
|----------|-----------|
| Portal is an in-app overlay, not a replacement index page | Preserves single-page WebGL project and local route compatibility |
| External project cards link to verified GitHub repositories | No unverified demo URLs |
| CRT pass is one shader with normalized 0..1 controls | One pass, low overhead, easy mobile gating |
| Default effects stay subtle/off except portal presentation | Keep existing Resonance look and performance |
| Independently implement requested ideas; do not reuse third-party source/assets | Keep Ether Resonance license unchanged and avoid attribution/relicensing confusion |

## Issues Encountered
| Issue | Resolution |
|-------|------------|
| Preview server stopped between turns | Restart after implementation and verify HTTP 200 |

## Resources
- Reference: https://jas.black/
- k8s-sim: https://github.com/eraseredraw/k8s-sim
- web-console: https://github.com/eraseredraw/web-console
