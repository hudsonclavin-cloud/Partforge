# PartForge: A Learning Guide

*Written for the project's owner — a first-year-engineering-student level of math, physics
and chemistry, and the ability to read simple code. Every chapter builds on the one before it.*

This guide was written by reading the repository as it stood on 2026-11-06, branch `main` at
commit `0974a62`. Every specific number, file name or function name below was read out of a
file in this repository; the path is given so you can check it yourself. Claims are labeled:

- **[Certain]** — a textbook fact, or something verified by reading the code/tests in this repo.
- **[Likely]** — supported by evidence in the repo but not independently proven here.
- **[Speculative]** — an informed guess, clearly flagged as such.
- **"from memory, verify"** — a fact I recall (a standard number, a historical date) that was
  not re-checked against a primary source in this pass. Treat these as leads, not facts.

---

## Chapter 1 — What PartForge Is, and the Shape of the Problem It Solves

**Main idea: PartForge turns a plain-language description of a physical part into checked,
measured 3D geometry, by making a language model write code in a tiny, rigid geometry
language and then grading that code's own output against what it claims about itself.**

### 1.1 The everyday version

Imagine asking a very capable but slightly careless intern to draw you a part. They're good at
listening to what you want, but not great at measuring their own work. If you just read their
drawing and said "looks right," you'd eventually get burned by something subtle — a hole that's
really 2 mm off-center, two parts that only *look* joined. PartForge's answer is: don't trust
the drawing, *measure the result*. It makes the intern write down a precise, numeric promise
("this hole is Ø98.6 mm, centered at (0,0), tolerance ±0.05 mm") and then it independently
renders the part and checks the promise against the actual geometry.

### 1.2 What kind of program this is

PartForge is one HTML file (`index.html`, 8,546 lines as of this read — `wc -l index.html`),
with no backend and no build step. **[Certain]** It runs in a browser, downloads a WebAssembly
build of the real OpenSCAD geometry engine (`openscad-wasm`, README.md "Stack" section), and:

1. sends your prompt (and optionally a photo) to a large language model (Claude by default,
   or another OpenAI-compatible model through various routes — README.md "AI providers"),
2. gets back a parametric OpenSCAD program with a structured comment block describing what it's
   supposed to be,
3. compiles that program in a Web Worker,
4. measures the resulting 3D mesh and compares it to what the comment block promised,
5. if it fails, tells the model exactly what's wrong (quoting the model's own numbers back at
   it) and asks for a corrected file — with a cap on how many tries it gets.

Two "grades" sit on top of the same pipeline. **Hobby grade** targets FDM 3D printing — wall
thickness, bed size, overhangs. **Flight grade** targets machined aerospace hardware for a
rocket club — three-decimal tolerances, material properties, and a set of real engineering
calculations (next few chapters). Same prompt loop, same gate, different doctrine text and
different declarations. (README.md, "Design grade: Hobby and Flight")

### 1.3 Why "measure, don't trust" is the whole point

A language model can write a comment that says "Ø98.6 mm bore, well-centered" next to code
that actually produces a 94 mm bore 3 mm off-center — not out of malice, just because writing
prose about geometry and writing geometry that matches the prose are two different skills, and
language models are better at the first. PartForge's design bet is: don't ask the model to be
right, build a referee that *can't be talked out of a wrong answer*, and let the model retry
against that referee as many times as it needs (within a budget).

This guide follows that referee downward: what geometry is (Chapter 2), how it's measured
(Chapter 3), what physical quantities get computed from it (Chapters 4–7), how tolerances and
honesty about data provenance work (Chapter 8), how the model is kept from inventing numbers
(Chapter 9), how the retry loop and the language-model plumbing work (Chapter 10), how all of
this got turned into something an AI *agent* (not a human in a browser) can use directly
(Chapter 11), and where the project actually stands today (Chapter 12).

**Limits, stated plainly.** The referee can only check what was declared. If the model declares
nothing (no SPEC block), the per-part checks don't run at all — README.md says this outright:
"No SPEC, or an assembly, skips the part checks with a note." A part that is geometrically
perfect but is *the wrong part* (a flat plate when you asked for an axe head) is a known failure
mode the checks cannot see by themselves — caught historically only by a separate, *advisory*
"intent judge" that scores but never rejects (README.md, "Design spec, geometry gate and
bench"). **[Certain]**

---

## Chapter 2 — Solid Geometry: How a Shape Becomes Numbers

**Main idea: every part in PartForge is built by combining simple solids with union,
intersection and difference (constructive solid geometry), and is only ever checked, exported
or measured as an approximation of that shape made of flat triangles (a mesh).**

### 2.1 Constructive solid geometry (CSG)

OpenSCAD — the language the AI writes — is a CSG language. You build shapes like `cube()`,
`cylinder()`, `sphere()` and combine them with three operations:

- `union()` — glue shapes together (logical OR)
- `difference()` — cut one shape out of another (subtract)
- `intersection()` — keep only what's shared by both (logical AND)

This is exactly like a Venn diagram, but in 3D and with solids instead of circles. A coffee mug
is a cylinder, *minus* a slightly smaller cylinder (`difference()`) to hollow it out, *union*'d
with a handle shape.

PartForge's geometry gate actually *uses* `intersection()` as a measurement tool, not just a
modeling tool: to check whether two declared parts are joined, it renders
`intersection(){ part_a(); part_b(); }` and asks whether the result is empty. If it's empty, the
parts don't touch — "a failure quotes the model's own promise... *left_arm() does not intersect
torso(); your SPEC promised 2 mm of overlap*" (README.md, "Design spec, geometry gate and
bench"). **[Certain]** This is the project's central trick: CSG isn't just how the part is
*built*, it's how the part's own claims are *tested* — by literally performing the boolean
operation the claim implies and inspecting what comes out.

### 2.2 From exact solid to triangle soup — the mesh

A `cylinder()` is mathematically a perfect round shape with infinitely smooth sides. A computer
screen, a 3D printer, and PartForge's measurement code all need something they can actually
hold in memory: a list of flat triangles stitched edge-to-edge, called a **mesh**. OpenSCAD
produces this mesh when it renders.

To turn a smooth curve into flat triangles, OpenSCAD picks a number of straight segments, `$fn`,
to approximate a circle. More segments = smoother curve = more triangles = slower to compute.
PartForge's flight-grade doctrine enforces a specific, *measured* way of choosing `$fn`, found
in `index.html` (appears 8 times, embedded as an OpenSCAD text fragment plus a matching JS copy
at line 905, function `fnFor`):

```
function fn_tol(d, tol = tess_tol) = max(24, ceil(180 / acos(1 - min(0.5, 2*tol/d))));
```

**2.3 Worked example: how many sides does a circle need?**

The geometric fact behind that formula is the **sagitta** (chordal deviation) of a regular
*N*-sided polygon inscribed in a circle of radius *r*: the gap between the polygon's flat side
and the true circle is

```
deviation = r · (1 − cos(π / N))
```

(`index.html` line 897, function `chordalDeviation` — the code comment marks this **[Certain]**,
it's elementary trigonometry.) PartForge's default curve tolerance is 0.01 mm (README.md,
Settings → "Curve tolerance (mm)"). Suppose we're tessellating a Ø98.6 mm motor-mount bore
(a number this project actually uses — STATUS.md, Gemini run record, "Ø98.600 ±0.05") and we
want the flat-faceted approximation to never deviate from the true circle by more than
0.01 mm. Solving the formula above for N, step by step:

1. `r = d / 2 = 49.3 mm`
2. `0.01 = 49.3 · (1 − cos(π/N))`
3. `1 − cos(π/N) = 0.01 / 49.3 = 0.0002028`
4. `cos(π/N) = 0.9997972`
5. `π/N = acos(0.9997972) = 0.02014 rad`
6. `N = π / 0.02014 ≈ 156`

So a 98.6 mm bore held to 0.01 mm curve tolerance needs about **156 facets** around its
circumference — far more than OpenSCAD's usual default of a few dozen, which is why flight
grade enforces this formula rather than leaving `$fn` to whatever the model happens to type.
The code's `fn_tol` floor of 24 and ceiling (the JS twin `fnFor`, line 905, caps at 3600 by
default) keep this from either under- or over-tessellating.

### 2.4 What a mesh can tell you, and what it can't

Once a part is a mesh, PartForge runs cheap, purely geometric checks on it before anything else:

- **Watertight?** Does every triangle edge have exactly one matching partner, so the surface
  has no holes? (Skipped above 150,000 triangles — too slow — README.md, "Limits".)
- **Single connected object?** Are all the triangles reachable from each other, or are there
  separate floating islands — a limb that never actually touched the torso? (Skipped above
  120,000 triangles.)
- **On the plate?** Does the lowest point sit at Z = 0?

These are all **[Certain]**, straightforward graph/topology checks on triangle data, and they
run before any dimension is even considered. The next chapter covers how PartForge measures
*dimensions* out of a mesh — which is harder, because a mesh has no idea which triangles belong
to "the bore" versus "the outer wall."

**Where this has limits.** A mesh is not a CAD solid in the engineering sense — it has no exact
curves, only flat approximations within the chosen tolerance, and it carries no manufacturing
intent (fits, surface finish, GD&T). README.md says this outright: "a mesh is not a STEP file...
fine for SLS, DMLS and CAM roughing, not for inspection... Machine to the sheet, not to the
mesh." **[Certain]**

---

## Chapter 3 — Measuring a Part That Doesn't Know It's Being Measured: Ray Casting

**Main idea: PartForge measures features like bores, outside diameters and hole patterns by
firing large numbers of mathematical rays at the mesh and recording where they hit — the same
physical idea as a laser rangefinder, applied to a shape that only exists as triangles.**

### 3.1 The idea of ray casting

A ray is a starting point plus a direction: "from here, going this way, forever." Ray casting
answers the question "where does this ray first hit the surface?" by testing it against every
candidate triangle and keeping the closest intersection. This is the same math used in computer
graphics to render shadows and reflections, and in robotics for simulated laser rangefinders —
one simple geometric primitive, reused everywhere once you have it.

PartForge's own comment (`index.html`, the paragraph above `meshOverlap`, line ~3652) explains
*why* it switched to rays: the old way of answering "does this gauge fit?" was to actually
compile `intersection(){ gauge(); main(); }` in the real CAD kernel (CGAL) and see if anything
came out — correct, but **8–27 seconds per gauge on the shipped templates**, because it
re-renders the *entire* part from scratch just to test one small feature. **[Certain]** The ray
version answers the same question — does solid A overlap solid B? — by testing vertices and
edges against the already-computed mesh, and the project's own measurement (STATUS.md, "The
gauge check reaches the same verdict... in 0.1 s per gauge instead of 8–27 s") shows the same
verdicts at roughly **100× the speed**. That ratio (0.1 s vs. ~20 s average) is the single
clearest return-on-investment number in this codebase.

### 3.2 How a bore gets measured

To measure a round bore, PartForge (`function` near `cmmIndex`/`rayHits`, index.html ~line
3640) fires rays from outside the part inward, at several stations along the bore's depth, and
at many angles around the circumference (the README names the actual numbers: "probed at five
stations by 72 rays each" — README.md, "The CMM"). **[Certain]** Each ray reports where it hit
the wall; collecting all the hit points at one station and fitting a circle to them gives that
station's diameter, and comparing stations gives roundness and taper. The centroid of all hit
points versus where the FLIGHT declaration *said* the bore should be gives the center offset.

**3.3 Worked example, with real failure numbers from this project**

README.md quotes the exact wording of a real failure message produced by this system:

> *"Bore 'motor bore': you declared Ø98.600 ±0.05 at (0, 0); measured Ø98.412 (min 98.380 /
> max 98.440), centre off 0.150 mm"*

Let's check the arithmetic the gate itself must be doing to decide pass/fail here:

1. Declared diameter: 98.600 mm, tolerance ±0.05 mm → acceptable range is **98.550 to 98.650 mm**.
2. Measured diameter: 98.412 mm.
3. Is 98.412 inside [98.550, 98.650]? No — it is **0.138 mm undersize**, more than 2.7× the
   stated tolerance. Fail, on diameter alone.
4. Measured range min/max: 98.380 to 98.440 mm → the bore itself is not perfectly round; its
   out-of-roundness is `98.440 − 98.380 = 0.060 mm`.
5. Center offset: 0.150 mm from the declared (0, 0) — fifteen times the diameter tolerance, so
   even if the diameter had been exact, this would fail on position alone.

This single quoted sentence actually carries three independent measurements (diameter,
roundness, and position) each checked against its own criterion — which is the point of
structuring a declaration as data rather than prose: the checker can grade each number
separately instead of eyeballing "close enough."

### 3.4 Go/no-go gauges, the same way

A "go/no-go gauge" in machining is a simple reference solid — a pin, a plug — used to check a
hole by trying to fit it in, rather than measuring the hole with an instrument. PartForge lets
the AI declare a *custom* gauge shape in code, compiles that small shape alone (fast, because
it's tiny — about 0.1 s per the README), and then asks the ray-based `meshOverlap()` function
(index.html line 3663) whether the gauge and the part overlap by more than `eps` (default
0.02 mm — a vertex or edge of either solid, nudged inward by that amount along its own normal,
landing inside the other solid counts as real overlap; a bare touching face does not). This
distinguishes "the gauge just touches the part" (fine — a tight fit) from "the gauge actually
interferes" (fail) using the same ray-hit machinery as the bore measurement above. **[Certain]**

**Where this has limits.** Ray casting against a triangle mesh is approximate wherever the mesh
itself is a tessellated approximation of a true curve (Chapter 2) — the method inherits whatever
error the curve tolerance already allows. It also assumes a watertight, correctly-wound mesh;
the code comment for `massProperties` (Chapter 4) notes that a mesh with *mixed* triangle
winding "gives garbage (not detected)" — i.e., there is a known class of bad input this system
cannot currently catch. **[Certain]**

---

## Chapter 4 — Mass, Center of Gravity, and Why You Can Compute Them From a Pile of Triangles

**Main idea: PartForge computes a part's mass, center of gravity and rotational inertia directly
from its triangle mesh using a classic calculus trick — tetrahedral decomposition — without
ever needing to know the part's CAD history, only its final shape and its material's density.**

### 4.1 The physics you already know

Three physical quantities describe how a solid object behaves under gravity and rotation:

- **Mass** (g or kg) — how much matter, `mass = density × volume`.
- **Center of gravity (CG)** — the single point where you could balance the whole object on
  a pin; physically, the average position of all its mass, weighted by where the mass is.
- **Moment of inertia** — how hard it is to *start it spinning* about a given axis; it depends
  not just on mass but on how far that mass sits from the axis (mass farther out resists
  spinning more, same idea as a figure skater who spins faster by pulling their arms in).

For a simple shape (a cube, a cylinder) you learned formulas for these in physics class. For an
arbitrary, irregular 3D-printed or machined part, there's no simple formula — but there is an
exact *method*.

### 4.2 The trick: every mesh is already a pile of tetrahedra

Picture the origin point (0,0,0) and one triangle of the mesh. Connect the origin to each of the
triangle's three corners: you now have a tetrahedron (a 4-sided solid, like a very simple
pyramid). Do this for *every* triangle in the mesh, and you've broken the whole solid into
tetrahedra whose individual volumes you *can* compute exactly with a simple formula — and which,
added together with the correct signs (some point "outward" from the origin, some "inward," and
the signs cancel to leave just the enclosed solid), give the exact volume, exact first moments
(for CG) and exact second moments (for inertia) of the whole mesh. This is a direct application
of the **divergence theorem** from calculus — the same mathematical fact that lets you compute a
volume integral as a surface integral, which is *exactly* what you have (triangles = a surface).

`index.html` line 558, function `massProperties`, implements exactly this, one triangle at a
time:

```js
const det = ax*(by*cz - bz*cy) + ay*(bz*cx - bx*cz) + az*(bx*cy - by*cx);  // 6× tetra volume
vol += det / 6;
mx  += det / 24 * (ax + bx + cx);   // first moment (for CG)
xx  += det / 60 * (ax*ax + bx*bx + cx*cx + ax*bx + ax*cx + bx*cx);  // second moment (for inertia)
```

STATUS.md records that this was independently **validated against a box and a cylinder to
0.1%** (STATUS.md, "What ships, and what proves it" table) — meaning the project checked this
numerical method against the exact textbook formulas for shapes where both can be computed, and
they agreed to within one part in a thousand. **[Certain]**

### 4.3 Worked example

Take a 6061-T6 aluminum centering ring whose mesh integration gives a volume of 50 cm³ (a
realistic size for the kind of ring this project's templates describe — README.md lists
"Centering ring" as a shipped flight template). `FLIGHT_MATERIALS['6061-T6']` in `index.html`
(line 928) gives `den: 2.70` (g/cm³) — a value the code marks `verify: true`, i.e. flagged in
the source itself as not independently re-confirmed against a live datasheet in this pass, so
treat the exact digit as **[Likely]**, not **[Certain]**, even though the method using it is.

```
mass = density × volume = 2.70 g/cm³ × 50 cm³ = 135 g
```

That's the whole arithmetic — the hard part was never the final multiplication, it was getting
an exact *volume* for an irregular shape, which is what the tetrahedral sum actually buys you.

### 4.4 Inertia and its eigenvalues

The code goes one step further than most hobbyist tools: after computing the inertia tensor
(a 3×3 matrix describing resistance to spinning about any axis, not just the X/Y/Z axes), it
calls `jacobiEigen3` (line 597) to find that matrix's **eigenvalues and eigenvectors** — the
three "natural" spin axes of the object and how resistant it is to spinning about each one. For
a rocket, this is directly useful: it's exactly the quantity OpenRocket and RASAero (named in
README.md, "Mass properties") need to simulate how the vehicle tumbles or stays stable in
flight. **Eigenvalue/eigenvector** is a concept from linear algebra: for a matrix *M*, a vector
*v* is an eigenvector with eigenvalue *λ* if `M·v = λ·v` — multiplying by the matrix just scales
the vector, doesn't rotate it. Here, those special directions are the part's principal axes of
rotation.

**Where this has limits.** The method assumes a consistent, correctly-wound mesh (Chapter 2's
"what a mesh can tell you" carries over) — the code's own comment flags that a mesh with mixed
winding direction "gives garbage (not detected)," meaning there's no safety check catching that
specific failure mode today. **[Certain]**

---

## Chapter 5 — Pressure Vessels: Why Wall Thickness Isn't Just a Guess

**Main idea: PartForge checks a pressurized part (a motor casing, a tank) with the exact
elasticity-theory formula for stress in a thick-walled cylinder (the Lamé equations), not the
simplified "thin-wall" formula most hobbyists use, and reports a safety factor against both
yield and ultimate strength.**

### 5.1 The physical picture

Pressurize a cylindrical tube from the inside and the wall develops three kinds of internal
stress at once, at any point in the wall: **hoop stress** (stretching around the circumference,
like a barrel hoop), **radial stress** (squeezing through the thickness), and **longitudinal
stress** (stretching along the tube's axis, from pressure pushing on the closed ends). These
three don't just add up in a simple way — combined, multi-directional stress needs a single
number to compare against a material's strength, and that number is the **von Mises stress**,
a specific combination of the three principal stresses that correlates well with when ductile
metals actually start to yield.

### 5.2 The exact formula PartForge uses (Lamé's equations)

For a cylinder with closed ends, internal pressure *P* only, inner radius *ri*, outer radius
*ro*, at the **inner surface** (where stress is worst):

```
σθ (hoop)          = P·(ro² + ri²) / (ro² − ri²)
σr (radial)        = −P
σz (longitudinal)  = P·ri² / (ro² − ri²)
```

`index.html` line 688, function `hoopStress`, cites this to "Timoshenko & Goodier, Theory of
Elasticity §28; Roark's Formulas for Stress & Strain (8th ed.) Table 13.5 case 1a" and marks it
**[Certain]** in the code comment itself — this is a standard, derivable result in elasticity
theory, not something invented for this project. The simpler formula many hobby-rocketry
references use instead — the **thin-wall (Barlow) formula**, `σ = P·r/t` — is only accurate when
the wall is thin relative to the radius (the code's own rule of thumb, also marked **[Certain]**/
**[Likely]**, is `ri/t ≥ 10`); PartForge computes *both* and reports which one the part actually
qualifies for (`thin_valid` field).

Von Mises combines the three principal stresses:

```
σ_vm = sqrt( ½ · [ (σθ−σr)² + (σr−σz)² + (σz−σθ)² ] )
```

### 5.3 Worked example, with real material numbers from this repo

Take a 6061-T6 aluminum tube (`FLIGHT_MATERIALS['6061-T6']`, index.html line 928: yield
`sy = 276 MPa`, ultimate `su = 310 MPa` — both flagged `verify: true` in the source, so
**[Likely]**, not independently re-checked here) with inner radius `ri = 49.3 mm` (half of the
98.6 mm bore from Chapter 2), wall thickness `t = 3 mm`, internal pressure `P = 2 MPa`
(≈ 290 psi — a plausible test/proof pressure, chosen here only to make the arithmetic concrete).

```
ro = ri + t = 49.3 + 3 = 52.3 mm
ro² = 2735.29, ri² = 2430.49, ro² − ri² = 304.80

σθ = 2 × (2735.29 + 2430.49) / 304.80 = 2 × 5165.78 / 304.80 = 33.90 MPa
σr = −2 MPa
σz = 2 × 2430.49 / 304.80 = 15.95 MPa

σ_vm = sqrt(0.5 × [(33.90 − (−2))² + ((−2) − 15.95)² + (15.95 − 33.90)²])
     = sqrt(0.5 × [35.90² + (−17.95)² + (−17.95)²])
     = sqrt(0.5 × [1288.8 + 322.2 + 322.2])
     = sqrt(0.5 × 1933.2) = sqrt(966.6) ≈ 31.1 MPa

safety factor against yield = σy / σ_vm = 276 / 31.1 ≈ 8.9
safety factor against ultimate = σu / σ_vm = 310 / 31.1 ≈ 10.0
```

Also check whether the thin-wall shortcut would have been valid here: `ri/t = 49.3/3 = 16.4`,
which is `≥ 10`, so in this particular case the simpler Barlow formula would actually have given
a reasonable answer too — but PartForge doesn't assume that; it checks the ratio every time and
only reports thin-wall as valid when the geometry actually earns it (`index.html` line 704,
`thin_valid: r_over_t >= 10`).

### 5.4 Why the project reports "COMPUTED," not "PASS," on some of these

A safety factor is only as trustworthy as the pressure and the material numbers that went into
it. If those numbers came from the model's own proposed default (the project's **tool default**
factor of 2.0 for hoop checks — README.md, "A declared safety factor can name an authority")
rather than from a cited standard or the user's own stated requirement, the result is reported
as **COMPUTED** rather than **PASS** — meaning "the arithmetic is right, but nobody has stood
behind the input numbers." This ties directly into Chapter 8's discussion of provenance.
**[Certain]**

**Where this has limits.** The code's own comment on bearing stress elsewhere in the file
(Chapter 7) calls its chosen allowable "a deliberately conservative figure, [Likely]" rather
than a hard standard — a reminder that "exact formula" and "exact input numbers" are different
claims, and this project is careful to only claim the first by default.

---

## Chapter 6 — The Atmosphere a Rocket Flies Through, and a Fin-Flutter Bug the Project Found and Fixed

**Main idea: PartForge models the real atmosphere with the 1976 U.S. Standard Atmosphere (how
air pressure, temperature and speed of sound change with altitude) to check whether a fin will
flutter apart in flight — and in doing so, it caught and corrected a long-standing factor-of-√2
error present in a popular hobby-rocketry reference formula.**

### 6.1 Why altitude matters to a fin

Air gets thinner and colder as you go up — this is why mountain peaks are cold and why jet
engines work differently at cruising altitude. Thinner air has lower density, which changes the
aerodynamic forces on a fin, and the speed of sound itself depends on temperature. A fin that's
perfectly safe at sea level can flutter (a self-feeding bending-and-twisting vibration that
tears a fin off) differently as the rocket climbs, so a proper flutter check needs the actual
atmosphere at the altitude in question, not sea-level numbers.

### 6.2 The 1976 Standard Atmosphere

`index.html` line 655, function `isa`, implements the internationally standard model of how
temperature and pressure vary with altitude, built from seven layers (troposphere, several
stratosphere sub-layers, etc.), each with its own temperature lapse rate. The code cites "NASA-
TM-X-74335 / NOAA 'U.S. Standard Atmosphere, 1976'" and marks the model **[Certain]**. Key
constants used, straight from the source: `g0 = 9.80665 m/s²` (standard gravity), `R = 287.05287
J/(kg·K)` (the specific gas constant for dry air), and a layer table starting at sea level,
288.15 K, with a lapse rate of −0.0065 K per meter (temperature *drops* about 6.5°C per
kilometer of altitude — a number many pilots and mountaineers learn as a rule of thumb; this
project encodes the exact standard value). The function also correctly distinguishes
**geometric altitude** (what an altimeter actually reports) from **geopotential altitude** (the
form the standard's layer table is built on), converting between them with Earth's effective
radius, 6,356,766 m. **[Certain]**

### 6.3 The flutter formula, and the bug

Fin flutter is checked with a formula originally from Martin's 1958 NACA Technical Note 4197,
restated in a 2025 revision of an amateur-rocketry reference article (Peak of Flight #615, by
Bennett — `index.html` line 718 cites this explicitly). The formula computes a **flutter
velocity** `Vf` — the airspeed at which a given fin, at a given altitude, starts to flutter —
from the fin's aspect ratio, taper ratio, thickness ratio, the shear modulus of its material, and
the local speed of sound and pressure ratio from the `isa()` function above.

The code's own comment is unusually direct about a mistake it found in a *different, popular*
hobby-rocketry source (the "Apogee #291" worksheet by Howard, 2011):

> "the extra '2·' in the denominator double-counts [a factor], and OVERESTIMATES Vf by √2
> (Bennett #615)."

In plain terms: the popular formula computed a flutter velocity that was **too high by a factor
of about 1.41** (√2 ≈ 1.41421) — meaning a fin design that the popular worksheet said was safe
up to some speed might actually start fluttering at a noticeably *lower* speed than claimed.
PartForge computes **both** the corrected ("Martin") and the uncorrected ("Apogee291") values and
clearly labels which is primary (`index.html` line 757: `const Vf = useOld ? Vf_291 : Vf_martin`,
defaulting to the corrected one), and marks this correction **[Likely]** rather than [Certain] —
honest about the fact that the correction itself reached this project through an amateur
publication's revision note, not a formally peer-reviewed paper.

**6.4 Worked example: the atmosphere at sea level**

Run `isa(0)` — sea level, no altitude correction needed:

1. At sea level, layer 0 applies: base temperature `Tb = 288.15 K`, lapse `L = −0.0065 K/m`,
   altitude above base `dH = 0`, so `T = Tb + L·dH = 288.15 K` exactly (room temperature is about
   293 K / 20°C, so standard sea-level air is modeled as a few degrees cooler — 15°C).
2. Pressure at sea level is defined as the reference, `P = 101325 Pa` (one standard atmosphere —
   a number you may recognize as "1 atm," `101325 Pa`, **[Certain]**, this is the SI-defined
   standard atmosphere).
3. Density: `rho = P / (R·T) = 101325 / (287.05287 × 288.15) = 101325 / 82,724.2 ≈ 1.225 kg/m³`
   — the commonly quoted sea-level air density **[Certain]**, a number worth memorizing because
   it recurs throughout aerospace and HVAC engineering.
4. Speed of sound: `a = sqrt(γ·R·T) = sqrt(1.4 × 287.05287 × 288.15) = sqrt(115,814) ≈ 340.3 m/s`
   — matching the commonly cited "speed of sound at sea level, ≈343 m/s at 20°C / ≈340 m/s at
   15°C" **[Certain]**; the small difference from "343" is exactly because this model uses the
   standard 15°C reference temperature, not 20°C room temperature.

A fin-flutter check at altitude simply re-runs this same calculation at the rocket's actual
altitude, getting thinner air (lower `P`, lower `a` once above the troposphere) that changes the
flutter velocity accordingly — and that altitude-dependence is exactly what a sea-level-only
hobby formula would miss.

**Where this has limits.** The correction factor itself (the √2 fix) is sourced to a single
amateur-publication revision, not an independently reproduced derivation inside this project —
explicitly marked **[Likely]** in the code's own comment. If you are designing a real fin for a
real flight, re-derive or independently confirm this correction before trusting it with
something expensive.

---

## Chapter 7 — Threads, Bolts and the Weakest Link in a Joint

**Main idea: PartForge checks three different, independent ways a threaded fastener can fail
(the bolt's own tensile strength, stripping the internal threads it's screwed into, and shearing
or crushing the bolt and the plate it passes through), each with its own formula and its own
margin of conservatism explicitly labeled.**

### 7.1 Why "it's just a bolt" hides three separate failure modes

A screw holding two plates together under load can fail in at least three physically distinct
ways:

1. **The bolt stretches and breaks** (tensile failure, in the threaded shank).
2. **The threads it's screwed into strip out** (the internal thread shears off, like unscrewing
   a worn-out wood screw).
3. **The bolt shears sideways**, or the hole it passes through **crushes (bears)** against the
   bolt — this happens when the load is *across* the bolt (shear) rather than trying to pull it
   straight out (tension).

Different failure modes need different formulas, and a part that's fine in one mode can still
fail in another, so a real check has to look at all three.

### 7.2 Tensile stress area — the "effective" cross-section of a thread

A threaded rod isn't a solid cylinder — thread is a helical groove — so its true tensile
strength uses an **effective cross-sectional area** smaller than the nominal (major) diameter
would suggest, called the tensile stress area, `As`. For ISO metric threads (`index.html` line
813–818, function `tensileStressArea_mm2`, citing ISO 898-1 §9.1.6.1, **[Certain]**):

```
As = 0.7854 × (d − 0.9382×p)²
```
where `d` is the nominal (major) diameter in mm and `p` is the thread pitch in mm.

**7.3 Worked example: an M6 bolt**

PartForge's own thread-pitch table (`index.html` line 777, `METRIC_COARSE_PITCH`) lists
`M6: 1.0` — a standard ISO coarse pitch of 1.0 mm for an M6 bolt. Plugging in:

```
As = 0.7854 × (6 − 0.9382×1.0)²
   = 0.7854 × (6 − 0.9382)²
   = 0.7854 × (5.0618)²
   = 0.7854 × 25.622
   ≈ 20.13 mm²
```

So an M6 bolt's *effective* load-bearing area is about 20.1 mm² — noticeably less than the
"obvious" nominal area of `π×3² ≈ 28.3 mm²` you'd get by (wrongly) treating it as a solid 6 mm
rod. That 29% difference is exactly why the effective-area formula exists rather than just using
`π·d²/4`.

### 7.4 Bolt shear and bearing

`index.html` line 873, function `boltShear`, checks the bolt in **shear** (sideways load):

```
τ = F / A         (A = tensile stress area, or shank area, depending on whether threads
                    cross the shear plane)
τ_allow = 0.577 × σy
```

The `0.577` factor is the **von Mises / distortion-energy relationship between tensile yield
(σy) and shear yield (τy)**: `τy = σy / √3`, and `1/√3 ≈ 0.577`. The code comment marks this
**[Certain]** — it's a standard result in mechanics of materials, the same von Mises idea used
for the pressure-vessel check in Chapter 5, just applied to a different stress state.

Bearing stress (the plate crushing against the bolt shank) is checked as `σb = F / (d × t)`
against the plate's yield strength — and the code's comment is explicit that many design codes
allow a *higher* bearing allowable (up to 1.5–2× yield) because local crushing near a hole is
less catastrophic than general yielding, but PartForge deliberately uses the plain 1.0×σy
figure, marked **[Likely]**, as the conservative choice. **[Certain]** that this choice was made
deliberately; **[Likely]** that 1.0×σy (rather than some higher allowable) is the "right" number
for any specific real design — the project is explicit that it chose caution over matching every
possible design code.

### 7.5 The bug this project's doctrine had, and the fix

This is the single most consequential bug found and fixed during the work recorded in this
repository's `docs/STATUS.md` and `docs/runs/`. The `boltShear` function (above) has **no
default** for `sigma_y_bolt_MPa` — it requires the caller to supply a real bolt-grade yield
strength, and without it the check simply cannot run. But the AI-facing instructions
(`flightSystemPrompt()` in `index.html`) used to tell the model that bolt grade "defaults to
8.8" and showed a worked example *without specifying a grade at all* — directly contradicting
what the actual check code does. **[Certain]**, verified by reading both the check function and
by the historical record below.

This was discovered empirically, not theoretically. `docs/runs/2026-10-06-gemini-flight-x5/
README.md` and `docs/STATUS.md` ("Flight ring × 5, live") record a real test: five live runs of
a Gemini-family language model designing a flight-grade centering ring through this exact
pipeline. Result: **0 of 6 passed on the first attempt**, and the STATUS.md entry states plainly
that "five of the six first attempts failed on one point: a bolt check with no bolt grade" —
i.e., the doctrine was *guaranteed* to make an AI designer fail its first try on almost every
flight part with a bolt check, because it was telling the model to omit information the checker
actually requires. **[Certain]**, this is a documented, reproduced measurement, not a guess.

The fix made the grade mandatory in the doctrine text and in its worked example
(`docs/STATUS.md`, "the doctrine now requires the grade"). The very next live run after the fix
**passed on attempt 1** (STATUS.md: "After the fix: the next run passed on attempt 1"). Two
further confirmation runs were blocked by the AI provider's own free-tier rate limiting (429
errors), not by anything in PartForge — so the sample size behind "fixed" is honestly small (one
clean pass after the fix, against zero before it), and `docs/STATUS.md` says so rather than
overclaiming a trend from one data point. **[Certain]** about what happened; the *strength* of
the evidence for "this fix generalizes" is honestly only **[Likely]**, by the project's own
admission.

**Why this matters as a lesson, not just a bug report:** a check can be mathematically perfect
and still be useless if the instructions that feed it are self-contradictory. This is a software
engineering lesson as much as a mechanical one — the referee (Chapter 1's framing) is only as
good as the rules it's told to enforce, and nobody had actually *run* the instructions against
the check they were supposed to satisfy until this empirical test did.

---

## Chapter 8 — Tolerances, Fits, and Telling the Truth About Where a Number Came From

**Main idea: PartForge treats every dimension and every load number as carrying a "provenance"
— whether it was cited from a real document, stated by the user, or proposed by the tool itself
— because a number's source changes how much you should trust it, even when the arithmetic
using it is identical.**

### 8.1 What a tolerance is, and why ±0.05 mm isn't the same promise everywhere

A tolerance states the acceptable *range* around a target dimension, not just the target. "Ø98.6
±0.05 mm" means anywhere from 98.55 to 98.65 mm is acceptable — Chapter 3's worked example showed
exactly how that range decides pass/fail. But a tolerance that's *stated* by a standards document
(a real engineering drawing requirement) is epistemically different from a tolerance the AI
designer simply typed because it had to put *something* — even if the digits are identical.

### 8.2 ISO 286 fits — a real worked example from the README

**ISO 286** is the international standard describing standardized "fits" between a hole and a
shaft — combinations of letter+number codes (like "H7" for the hole, "g6" for the shaft) that
each specify an exact tolerance band, so that two parts made by different shops to the same
callout will actually fit together the way the designer intended (a "clearance fit" that slides
freely, versus a "transition fit" that's snug, versus a "press fit" that must be forced on).

README.md gives this exact worked conversion: "H7/g6 on a 101.60 bore... turns into
**101.600/101.635 over 101.566/101.588**." Reading that: the hole (H7) is toleranced
101.600–101.635 mm (it can only be *equal to or larger than* nominal — H-class holes never go
undersize), and the shaft (g6) is toleranced 101.566–101.588 mm (always *at or under* nominal).
The guaranteed minimum clearance between them is `101.600 − 101.588 = 0.012 mm`, and the
guaranteed maximum clearance is `101.635 − 101.566 = 0.069 mm` — so no matter which end of each
tolerance band the actual parts land on, assembling them always gives *somewhere* between 0.012
and 0.069 mm of clearance, never an interference. That's the entire purpose of a standardized fit
system: it guarantees a *known range* of outcome from two parts made independently, to two
different tolerance callouts, without either shop ever measuring the other's part.

### 8.3 O-ring glands: the step-by-step lookup that caught a real mistake

The reference-data lookup for O-ring seal grooves (`dbPickORing`, described in README.md,
"The lookups are worked, not quoted") does the arithmetic rather than handing over a raw table
row, because — as the README states directly — doing that arithmetic by hand is exactly where a
real design mistake was found: "it recalled a dash size, then cut its groove to the wrong
chart's depth... the dry run's end cap had written 88.27 and cut its radial groove to the
face-seal depth" instead of the correct radial-groove depth. **[Certain]**, this is reported as
an actual, caught error from a real design attempt recorded in this project's history
(`docs/dryrun`-related material, summarized in README.md). The groove bottom diameter B1 is
computed as `(A − B1)/2 = squeeze`, derived directly from the per-dash Parker Table 4-2 numbers
rather than re-typed by the AI from memory — removing exactly the step where the earlier mistake
happened.

### 8.4 The three-way provenance label, and why "default" is the safe reading of silence

Every declared dimension and load input carries one of three provenance tags
(README.md, "Where every number came from"):

| Tag | Meaning | What it changes |
|---|---|---|
| `cited` | Traced to a real document the designer names — a standard, a datasheet, a drawing | Highest confidence; demoted automatically to `default` if a "cited" claim has no actual reference |
| `user` | The person asking for the part stated it directly | Taken as the real requirement |
| `tool default` (absent = this) | PartForge's own process-capability-based proposal | A load check computed from this reports **COMPUTED**, never **PASS** |

The project states the design principle explicitly: "Absent means default, because that is the
safe reading of silence... Provenance never decides pass or fail — being honest about it has to
cost nothing." **[Certain]**. In other words: provenance labeling doesn't make a part *fail* that
would otherwise pass — it only changes what the final report is allowed to *claim* about *why*
it passed. This is a deliberate design choice to separate "is the arithmetic satisfied" from "can
you trust the number that went into the arithmetic," rather than conflating the two into a
single pass/fail bit.

### 8.5 Tier A/B/C — what kind of document a part earns

Not every passing geometry check means the same thing for safety. PartForge classifies a part
into a tier (README.md, "What kind of part this is, and therefore what document"):

- **Tier A** — a simple passive part whose critical features are all checkable from geometry
  (e.g. a bulkhead) → gets a full **manufacturing sheet**.
- **Tier B** — anything involving a bond, weld, laminate, or pressure boundary → the geometry
  being right says nothing about whether the part is *safe*, because safety there depends on a
  process (a cure cycle, a weld procedure) the model has no way to verify. It gets an
  **interface control drawing** instead — explicitly with "no result column, no release status."
- **Tier C** — energetic hardware — geometry is "never a sign-off."

A declared tier can only escalate (get stricter), never de-escalate — "a part claiming tier A
while declaring a pressure boundary is still tier B." **[Certain]**. This is the project
refusing to let a convenient self-classification override a safety-relevant fact it can detect
from the declaration itself (a pressure check present means it isn't simple geometry anymore).

**Where this has limits.** The provenance system can only be as honest as what the model
chooses to write — nothing *forces* a correct citation, it only *demotes an incorrect claim of
one*. And several load-safety factors used as "tool default" (2.0 for hoop and bolt shear, 1.5
for flutter) are the project's own proposals, not a cited published standard — README.md is
explicit that a NASA-standard alternative exists (`design_factors_nasa.json`) but using the
NASA numbers is "choosing a published factor... not conformance," and "an amateur high-power
rocket is not spaceflight hardware." **[Certain]**, directly quoted from the project's own
documentation.

---

## Chapter 9 — Reference Data and the Confabulation Problem

**Main idea: a language model asked about real-world hardware will confidently invent plausible
numbers it does not actually know (confabulation), so PartForge hands the model only numbers
drawn from verified tables with a confidence label, and was caught making exactly this mistake
once — a bug the project calls the "Z9000 trap."**

### 9.1 What "confabulation" means here

A language model trained on huge amounts of text has seen countless real motor designations,
part numbers, and specifications. If you ask it about one it doesn't actually know, it can
produce something that *looks* exactly like a real answer — same format, same units, plausible
numbers — purely from pattern-matching on how answers of that type usually look, with no actual
grounding in a real fact. This is sometimes called "hallucination"; this project's own docs
prefer "confabulation," which is arguably the more precise word (confabulation, in the clinical
sense, is producing a false but confidently-stated memory, which is closer to what's actually
happening than "hallucination," a word more associated with sensory perception). Either word
describes the same risk: **a wrong number dressed up exactly like a right one is the most
dangerous thing a tool like this can produce**, as README.md puts it almost verbatim in the DXF
context ("a wrong number wearing a citation is the most dangerous thing this tool could
produce"). **[Certain]**, directly quoted.

### 9.2 PartForge's defense: give the model real rows, each with a confidence label

Rather than trust the model's memory, PartForge hands it rows read straight out of real,
licensed datasets: 122 body tubes, 62 couplers, 107 centering rings "from LOC, Madcow, Blue Tube,
PML, Giant Leap and Estes," plus 1,037 motors with certified performance data from ThrustCurve.org
(README.md, "Reference data"). **[Certain]**, cited to the openrocket-database (Apache-2.0) and
thrustcurve-db (ISC) projects the README names, with full provenance in `data/README.md` and
`docs/data/PROVENANCE.md`. Every row carries its own confidence tag — `certain`, `likely`, or
`recall` (explicitly meaning "a model-generated best guess, not a verified fact," per the
README's own usage) — and the doctrine tells the model never to upgrade a `[recall]` value to a
stated fact.

### 9.3 The Z9000 trap, worked through

The bug: ask about a motor designation the data simply doesn't have — say, a made-up "Z9000" —
and the old lookup code (`dbHints()`) would, instead of saying "not found," notice that the
*maker's name* matched something in the table and hand back *that maker's other, unrelated
hardware* as if it were relevant. The AI designer, seeing real-looking numbers come back from
"the lookup," had every reason to treat them as if they described the motor actually asked
about — a model confabulating on top of a tool that was *itself* quietly substituting the wrong
answer, compounding the error instead of catching it.

`docs/STATUS.md`, Gen 33, records the fix precisely: `dbHints` now explicitly says *"Motor Z9000:
NOT in the reference data... do not borrow [a figure] from a similar motor"* rather than silently
substituting. **[Certain]**. Nine new automated tests (`tests/flight-db.test.mjs`, per
STATUS.md) check that this fix doesn't accidentally over-trigger on things that merely *look*
like the trap — thread designations, laminate names, steel grades, and real tube part numbers
all still work normally; only an actually-unrecognized *motor* name triggers the explicit refusal.
**[Certain]**.

This is a clean, general lesson that generalizes well beyond rocketry: **a lookup tool that is
allowed to return something "close enough" when the exact thing isn't found will eventually hand
a language model a plausible-looking wrong answer, and the model will treat a tool's output as
ground truth even when the tool quietly changed the question.** The fix is never to substitute —
only to say, explicitly, "not found," and let the model (or the person) decide what to do with
that honest gap.

### 9.4 The "worked, not quoted" principle, generalized

Chapter 8.3 already covered one instance of this — `dbPickORing` doing the gland-depth
arithmetic itself rather than handing over a raw dimension the model might misapply — but
README.md states it as a general design rule across four different lookup functions
(`dbPickORing`, `dbPickDrill`, `dbPickStock`, `dbBoreMm`), each of which performs the
engineering *step* (not just the data retrieval) in code, specifically because that step is
where a real mistake was previously caught. The logic in all four cases is the same shape as
Chapter 9.3: when in doubt, don't guess on the model's behalf, and don't let a tool call look
more authoritative than it actually is.

**Where this has limits.** `dbBoreMm`'s text-reading heuristic — described in `docs/STATUS.md`
"Open, with numbers," item 3 — "reads across 'for a'": a bulkhead *for a* 98 mm motor mount still
yields a 98 mm bore reading even though that's describing the *motor*, not necessarily a sealing
bore — "safe for stock (oversize), not for a seal." The project states this limitation itself
rather than hiding it, which is exactly the honesty standard this guide is trying to model.
**[Certain]**, directly from the project's own open-issues list.

---

## Chapter 10 — The AI Loop: Declarations, Retries, and the "Contract Floor"

**Main idea: PartForge doesn't trust a single AI response — it treats a generation attempt as a
hypothesis to be tested, gives the model a bounded number of chances to fix a failing hypothesis
using its own measured failure as the correction signal, and enforces a rule that a retry can
never "fix" a part by quietly declaring less about it than the previous attempt did.**

### 10.1 The structure of a declaration: SPEC and FLIGHT

Every generated part opens with a comment block (the "SPEC") stating, in a structured, parseable
form, what the part is, what pieces it has, which pieces join which, what proportions and
relative positions matter. Flight grade adds a second block, "FLIGHT," naming every dimension a
real shop would actually put an instrument on, plus which engineering checks apply (README.md,
"Design spec, geometry gate and bench" and "Flight grade"). These aren't just documentation —
they are the literal input to the measurement code from Chapters 2–7: a bore only gets measured
at all because it was *named* in the FLIGHT block (Chapter 3), a bolt check only runs because a
grade was *declared* in it (Chapter 7's bug story).

### 10.2 The retry loop and its budget

`index.html` line 7536–7561 implements the actual retry policy:

```js
const MAX_REPAIRS = 2;              // for a compile error, not a check failure
const GATE_MAX_RETRIES = 2;         // baseline, for a check failure
const GATE_MAX_RETRIES_CAP = 6;
function gateRetryBudget(g){
  const n = (g.spec?.parts?.length) || 0;
  return n ? Math.min(GATE_MAX_RETRIES_CAP, GATE_MAX_RETRIES + n) : GATE_MAX_RETRIES;
}
```

So the retry budget isn't a flat number — it scales with how many parts were declared, capped at
6. The code comment justifies this with an actual empirical observation from hand testing on the
live site: "rejections ranking exactly by declared part count (hulk 11, retriever 7, allen key 2,
gear 1)... monotone down, stopped by a flat cap of 2 rather than by converging" — meaning a flat
budget of 2 retries was cutting off multi-part figures *before they had converged*, purely
because there were more parts and therefore more independent ways to be wrong, not because the
model was failing to improve. **[Certain]**, this is a direct quote of the project's own design
rationale, grounded in an observed pattern, not a theoretical argument alone.

### 10.3 The failing message, and why it quotes the model's own numbers back

`retryPromptFor` (line 7547) builds the exact message sent back to the model on a failure. It
doesn't say "it's wrong" — it lists the specific failed checks, then appends the actual measured
geometry ("Measured from your own output: ... mm, ... cm³, ...% overhang"), explicitly framed as
"measurements of the actual geometry, not opinions." This matters because it's the same pattern
as Chapter 3's bore-measurement quote: a specific, falsifiable number is much harder for a
language model to argue past or rationalize than a vague "this seems wrong."

### 10.4 The contract floor — the single cleverest rule in the loop

Here's the trap a naive retry loop would fall into: if the only thing being graded is "did the
checks pass," then the *cheapest* way for a model to satisfy a failing check is to simply stop
declaring the thing that's failing — delete the SPEC entry for the bore that's out of tolerance,
and suddenly there's nothing left to check. The retry prompt text says this outright: "Deleting a
declaration does not fix the part, it only stops the check, and a file that declares less than
this one is scored as a regression."

The mechanism enforcing this, mentioned across the README and STATUS.md as the "contract floor,"
is a scoring rule applied when choosing which of several attempts to keep: an attempt that
declares *fewer* checkable things than an earlier attempt is never preferred, even if it
"passes" more cleanly — because passing by omission isn't actually a pass. `headless/llm.mjs`'s
`design()` function (summarized in this project's own README/STATUS as a faithful headless replica
of this exact loop) implements this as `declaredScore()`, and `headless/test/` has a specific
test case built around exactly this scenario (summarized in prior session notes on this repo:
"one passes by deleting its SPEC and is not chosen; its honest third attempt is" — STATUS.md,
Gen 36). **[Certain]** that the rule exists and is tested; the exact internal scoring arithmetic
of `declaredScore()` was not re-read line-by-line in this pass, so treat the *mechanism's name
and behavior* as [Certain] (directly documented and tested) and its precise internal formula as
**[Likely]** without re-reading `headless/llm.mjs` directly.

### 10.5 Why the system prompt is cached, and what that has to do with cost

README.md notes: "Each retry carries the previous attempt, so a part that spends its whole
budget costs several times a clean run in tokens... On Anthropic the system prompt is cached, so
every call after the first reads it at a tenth of the price." This is using a real feature of
modern language-model APIs — **prompt caching** — where a long, unchanging block of instructions
(the doctrine, Chapters 5–8's rules, encoded as the system prompt) is stored server-side after
the first call in a conversation and billed at a steep discount on every subsequent call in the
same retry sequence, because the model provider doesn't have to re-process identical text from
scratch. This is why a six-part figure that burns its whole retry budget costs "several times" a
clean first-try part, rather than, say, ten times — most of the repeated content (the doctrine) is
cheap on every call after the first.

**Where this has limits.** The retry loop is deterministic about *what* it checks, but the model's
*response* to a given failure is not guaranteed to converge — the budget exists precisely because
convergence isn't assumed, and a run that still fails after the full budget is shown with an
honest trend statement ("kept the best of 4 attempts — 2 checks still failing (was 5)") rather
than silently given up on or silently passed. **[Certain]**.

---

## Chapter 11 — From One HTML File to an AI Agent's Tool: Software Architecture

**Main idea: PartForge's entire checking logic lives inside one browser file, but a separate
build step mechanically extracts that exact logic into a form that runs in plain Node.js — with
an automated test that fails the build the moment the two copies drift apart — so an AI *agent*
(not a human with a browser) can run the identical checks directly.**

### 11.1 The problem: the checks only existed inside a browser

Everything in Chapters 2–10 is implemented as plain JavaScript functions inside `index.html` —
but that file also contains the entire user interface: buttons, dialogs, DOM manipulation, a 3D
viewer. An AI coding agent working on a part doesn't want a browser; it wants to call a function
and get a verdict. Rewriting the checking logic by hand in a second file would create exactly the
"two copies of the truth drifting apart" risk every engineer eventually gets burned by.

### 11.2 The solution: extract, don't duplicate

`headless/build.mjs` solves this with static code analysis: it uses the `acorn` JavaScript
parser to read `index.html` as a syntax tree, starts from a list of named "root" functions
(54 names, per earlier reading of this file this session), and walks the *actual reference
graph* — every function those roots call, and every function those call, and so on — pulling out
exactly the subset of `index.html` that those roots transitively need, byte-for-byte as written.
The result is written to `headless/core.gen.mjs` — **993,795 bytes** on disk as of this read
(`ls -la headless/`), i.e. nearly a megabyte of extracted, unedited application logic.

A small number of browser-only features (5, called `SHIMS`) get swapped for Node equivalents:
most importantly, rendering. In the browser, OpenSCAD compiles inside a Web Worker;
`headless/prelude.mjs` and `headless/render-worker.mjs` replace that with a small pool of Node
`worker_threads` (capped at 2 threads — the file's own comment explains that a third thread
measured *slower* on a 4-core test machine, because the geometry engine itself is
CPU-intensive enough that oversubscribing cores hurts more than it helps). Each render gets a
hard timeout (default 180,000 ms); if a render runs past it, that worker thread is killed and
replaced, rather than letting one stuck render block the whole queue. **[Certain]**, read
directly from `headless/prelude.mjs` in this session.

### 11.3 The drift guard

The genuinely clever part isn't the extraction — it's `build.mjs --check`, wired into the test
suite (`tests/run.mjs`, per README.md and STATUS.md). It re-runs the exact same extraction
against the current `index.html` and fails the test if the result differs from the committed
`core.gen.mjs`. This converts "did someone forget to regenerate the headless copy after editing
the browser app" from a silent, eventually-discovered bug into an immediate, loud test failure —
the same philosophy as Chapter 1's geometry gate, just applied to the project's own build
process instead of to a generated part.

### 11.4 What gets built on top: a JSON API, a CLI, and an MCP server

`headless/partforge.mjs` wraps the extracted core into high-level functions (`check()`,
`render()`, `lookup()`, `templates()`, `doctrine()`, `dxf()`) that each return a single,
consistently-shaped JSON object — an "evidence envelope" — with fields: `ok`, `value`, `units`,
`confidence` (one of `measured`/`derived`/`cited` — notice this mirrors Chapter 8's provenance
idea, just renamed for a different context), `provenance`, `assumptions`, a `refusal` object
(instead of throwing an exception, a tool that can't answer returns a structured reason *why*,
plus `what_would_help`), and a `summary`. **[Certain]**, this exact shape is defined in
`headless/mcp.mjs`'s Zod schema (read this session).

On top of that sits **MCP** — the **Model Context Protocol**, a standard way for a chat client
(like Claude) to discover and call tools exposed by an external program. `headless/mcp.mjs`
exposes exactly six tools over this protocol — `check_part`, `render_part`, `lookup_reference`,
`get_template`, `get_design_doctrine`, `dxf_to_part` — all marked `readOnlyHint: true` and
`destructiveHint: false` (metadata a client can use to decide a tool is safe to call without
asking permission every time), running over two different transports: `stdio` (for a local tool
like Claude Code talking to a locally-running process) and `mcp-http.mjs`'s Streamable HTTP
server (for a tool like claude.ai, running in the cloud, to reach a server hosted on the public
internet). **[Certain]**, read directly from both files this session.

### 11.5 Why the HTTP server needs its own security chapter

Exposing a tool server to the public internet is a different risk profile than running it
locally, and `mcp-http.mjs` (read in full this session) layers several specific defenses, each
with a stated reason in its own comments:

- **Host-header allowlist** — defends against **DNS rebinding**, where an attacker's domain is
  pointed at the server's IP so a browser treats a malicious page as "same origin" with it.
- **Constant-time token comparison** (`crypto.timingSafeEqual`) — an ordinary string comparison
  (`===`) returns slightly faster the moment it finds the *first* mismatched character, which an
  attacker can measure and exploit to guess a secret one character at a time (a **timing
  attack**); comparing in constant time removes that signal.
- **Per-client rate limiting** (a token-bucket algorithm, default 30 calls/minute) and a hard cap
  on how many calls may be queued at once (`MAX_QUEUE`, default 4) — because a single slow render
  can take up to 90 seconds (README.md, "A render that will not finish"), and without a queue
  cap, a burst of requests could queue up an hour of pending CPU work.
- **A render timeout of 200 seconds**, deliberately kept under the 240-second per-call limit the
  comment says claude.ai itself imposes — so a slow part fails with an explicit, useful reason
  ("render exceeded... and was stopped") instead of the *client* silently timing out with no
  explanation at all.

All of this was tested, per STATUS.md, "in clean Ubuntu 24.04, and under real systemd, including
a render killed by its time limit inside the syscall filter" and rated "1.3 OK" by the standard
Linux `systemd-analyze security` auditing tool — but explicitly "not yet on a real VM: that needs
a machine and a DNS name" (STATUS.md, Gen 33). **[Certain]**, this is the project's own honest
statement of what has and hasn't actually been deployed and tested in the real world versus in a
clean test container.

**Where this has limits.** The extraction and the headless package give an agent the *checks*,
but not a browser, a viewer, or a share link that a human could open without this app — the
README is explicit that the whole point of this split is "the agent builds and tests; the person
gets a link that opens the finished part in this app" (README.md, "For agents"), i.e. this is
deliberately a division of labor, not a replacement of the browser app.

---

## Chapter 12 — What's Done, What's Next

**Main idea: PartForge's engineering math and its geometry-checking pipeline are extensively
tested against analytic and real-engine ground truth; its live-AI-model behavior has been tested
far more thinly, against one real provider, with honest gaps recorded rather than glossed over.**

### 12.1 What's done and what's next

| Component | Status | What it showed |
|---|---|---|
| Core engineering math (Lamé stress, flutter, threads, bolt shear, ISA atmosphere, mass properties) | **Done and tested** | Mass properties validated against a box and cylinder to 0.1% (STATUS.md); formulas cited to named sources (Timoshenko & Goodier, NACA TN 4197, ISO 898-1); the flutter-formula √2 overestimate in a popular reference was identified and corrected |
| Geometry gate (SPEC checks, joints, containment, shape-profile checks) | **Done and tested** | README.md and STATUS.md describe a large automated suite; STATUS.md's own count of total assertions (**733**, README.md "Stack"/flight-grade section) does not match STATUS.md's own summary table one line above it (**"724 Node assertions"**) — this is a real, small inconsistency between two of the project's own documents, noted here rather than silently resolved one way |
| Flight CMM (ray-cast bore/OD/hole-pattern measurement, go/no-go gauges) | **Done and tested; also a real performance win** | Same verdicts as the old CGAL-intersection method, at ≈100× the speed (0.1 s vs. 8–27 s per gauge, STATUS.md) |
| Reference-data lookups (motors, tubes, O-rings, fasteners, drills, stock) | **Done; one real confabulation bug found and fixed** | The "Z9000 trap" — an unrecognized motor used to silently return an unrelated same-maker result; fixed with 9 new tests (STATUS.md Gen 33) |
| AI retry loop, contract floor, provenance labeling | **Done and tested with mocked models; one real doctrine bug found and fixed via live testing** | The bolt-grade doctrine contradiction (Chapter 7.5) — found only by actually running live AI model calls against the real checks, not by code review alone; 0-of-6 passes before the fix, 1-of-1 (quota-limited) after |
| Headless extraction + drift guard | **Done and tested** | `core.gen.mjs` verdicts match the browser on all 10 reference cases (STATUS.md); the extraction is re-verified on every test run |
| MCP server (stdio + Streamable HTTP) | **Built and tested against mocks; not yet deployed to a real, publicly reachable VM** | Security guards (Host allowlist, rate limiting, timeouts) tested under real systemd in a clean container; STATUS.md states explicitly "not yet on a real VM: that needs a machine and a DNS name" |
| Live testing against real AI providers | **Thin — one provider (Google Gemini), small sample, honestly reported** | One provider check passed; one hobby part passed on attempt 1; flight-ring runs went 0-of-6 before the doctrine fix and 1-of-1 (quota-limited) after; a requested Groq test could not run because this project's own working session had no Groq API key and its sandbox's network policy blocked `api.groq.com` outright |
| DXF import | **Reads geometry; does not yet read tolerances** | 55 automated assertions against 13 generated fixtures, plus 5 fixtures rendered through the real engine (STATUS.md); DXF `DIMENSION` entities are not yet converted to a declared, `cited`-provenance tolerance — a stated, open gap (STATUS.md, "Open, with numbers," item 4) |

### 12.2 Ordered next steps, with the reason for each

1. **Resolve the 733-vs-724 assertion-count discrepancy between README.md and STATUS.md.** It's
   a small thing, but this guide's own honesty rule is "if the code contradicts the docs, say so"
   — and here it's the docs contradicting each other, which is worth fixing first because it's
   cheap and because an inconsistency this small, left alone, erodes trust in the larger, harder-
   to-verify claims nearby it.
2. **Get a second provider's live-test data (Groq, or any provider this session's network policy
   actually allows), to check whether the bolt-grade doctrine fix (Chapter 7.5) and the general
   retry-loop design generalize beyond one AI provider's specific behavior.** The current
   evidence is exactly one provider, one small sample; the project's own documentation is honest
   that this is thin, and the next most valuable test is simply *more of the same kind of test*
   with a different model family.
3. **Deploy the MCP HTTP server to a real, publicly reachable VM with a real DNS name**, since
   STATUS.md explicitly flags this as the one step not yet done, with everything else (install
   script, systemd hardening, rate limiting) already built and tested in a clean container.
4. **Read Parker's own ORD 5700 catalog directly** (STATUS.md, "Open, with numbers," item 2) —
   every O-ring gland number in this project currently traces back to secondary transcriptions
   of that catalog, not the primary document itself, and the project's own notes flag this as the
   reason several `[recall]`-labeled figures haven't been upgraded to `[certain]`.
5. **Extend the DXF importer to read `DIMENSION` entities into declared, `cited`-provenance
   tolerances** (Chapter 8's provenance system, Chapter 12.1's "DXF import" row) — the project's
   own notes describe the data-handling trap already identified (group code 42 is optional in
   real-world DXF output and must be computed from geometry, not just read) but say the actual
   implementation hasn't been done yet.

### Self-check questions

1. Why does PartForge insist on measuring a part's rendered mesh instead of trusting the AI
   model's own description of what it built? *(Chapter 1)*
2. What are the three CSG operations, and which one does the geometry gate itself actually
   perform as a measurement, not just a modeling step? *(Chapter 2)*
3. Given a curve tolerance of 0.01 mm and a bore diameter of 98.6 mm, roughly how many polygon
   facets does `fn_tol` need, and what formula gets you there? *(Chapter 2)*
4. What advantage did switching bore and gauge measurement to ray casting give over the earlier
   CGAL-intersection method, and by roughly what factor? *(Chapter 3)*
5. What calculus theorem underlies computing a solid's exact mass, center of gravity and inertia
   tensor directly from its triangle mesh, with no knowledge of how it was modeled? *(Chapter 4)*
6. Why does PartForge use the full Lamé thick-wall pressure-vessel equations instead of the
   simpler thin-wall (Barlow) formula by default, and under what condition does it consider the
   simpler formula valid? *(Chapter 5)*
7. What specific numerical error did this project identify in a popular hobby-rocketry fin-
   flutter worksheet, and by what factor did that error overestimate the safe flutter speed?
   *(Chapter 6)*
8. Name the three distinct ways a bolted joint can fail that PartForge checks separately, and
   explain why a single pass/fail check wouldn't be enough. *(Chapter 7)*
9. What was the actual, measured pass rate (first attempt) for flight-grade bolted parts before
   the doctrine fix described in Chapter 7.5, and what exactly was wrong? *(Chapter 7)*
10. What are the three provenance tags PartForge attaches to a declared number, and why does the
    project insist that provenance "never decides pass or fail"? *(Chapter 8)*
11. What is the "Z9000 trap," and what general principle about lookup tools and language models
    does it illustrate? *(Chapter 9)*
12. What is the "contract floor," and what failure mode in a naive retry loop is it specifically
    designed to prevent? *(Chapter 10)*
13. What is a "drift guard," and what specific problem does `build.mjs --check` prevent for the
    headless package? *(Chapter 11)*
14. Name two of the specific security defenses in `mcp-http.mjs` and the specific attack each one
    defends against. *(Chapter 11)*
15. According to this guide's own "What's done and what's next" table, which single component has
    the thinnest real-world evidence behind it, and why? *(Chapter 12)*

### Glossary

| Term | Meaning |
|---|---|
| CSG (constructive solid geometry) | Building 3D shapes from simple solids combined with union, intersection and difference |
| Mesh | A 3D shape approximated as a connected set of flat triangles |
| Watertight | A mesh with no gaps — every triangle edge has a matching partner |
| Tessellation | The process of approximating a curved surface with flat triangles or polygon segments |
| Sagitta / chordal deviation | The gap between a flat polygon segment and the true curve it approximates |
| Ray casting | Finding where a mathematical ray (a point plus a direction) first hits a surface |
| CMM (coordinate measuring machine) | A real instrument (and here, PartForge's simulated equivalent) that measures physical dimensions by probing a surface |
| Go/no-go gauge | A simple reference solid used to check a feature by seeing whether it fits, rather than by measuring with an instrument |
| Center of gravity (CG) | The single point at which an object's whole weight can be considered to act |
| Moment of inertia | A measure of how much an object resists starting to spin about a given axis |
| Eigenvalue / eigenvector | For a matrix, a direction (vector) that the matrix only stretches, never rotates, and the amount it stretches by |
| Divergence theorem | A calculus theorem relating a volume integral to a surface integral over its boundary — the basis of computing mass properties from a mesh |
| Hoop stress | The stress around the circumference of a pressurized cylinder, "hooping" it like a barrel band |
| Von Mises stress | A single combined-stress number used to predict yielding under multi-directional stress |
| Thin-wall / thick-wall (Lamé) formula | Two levels of accuracy for pressure-vessel stress; thin-wall is a simplification valid only when wall thickness is small relative to radius |
| ISA (International Standard Atmosphere) | The standardized model of how temperature, pressure and density vary with altitude |
| Fin flutter | A self-feeding aerodynamic vibration that can tear a fin off a vehicle in flight |
| Tensile stress area | The effective (reduced) cross-sectional area of a threaded fastener, accounting for the thread's helical groove |
| Shear / bearing failure | Two distinct bolted-joint failure modes: the bolt itself shearing sideways, versus the hole/plate material crushing against it |
| ISO 286 | The international standard for standardized hole/shaft tolerance "fits" |
| Provenance | The record of where a number came from (cited standard, user statement, or tool default), tracked separately from whether a check passed |
| Tier A / B / C | PartForge's classification of how much a passing geometry check can actually certify about a part's safety |
| Confabulation | A model confidently producing a plausible but false "fact" it does not actually know — this guide's preferred term over "hallucination" |
| MCP (Model Context Protocol) | A standard protocol letting a chat client discover and call tools exposed by an external program |
| Evidence envelope | A consistently-shaped response (value, units, confidence, provenance, refusal) that every PartForge tool call returns |
| Contract floor | The rule that a retry attempt is never preferred over an earlier one if it declares less about the part, closing the loophole of "passing" by omission |
| Drift guard | An automated test that fails the build if a generated/extracted file (here, `headless/core.gen.mjs`) no longer matches what regenerating it from the source would produce |
| DNS rebinding | An attack where a domain name is pointed at a local/internal IP address to trick a browser into treating a malicious external page as same-origin with a local server |
| Timing attack | An attack that infers a secret value by measuring how long a comparison operation takes, exploited by `===`-style comparisons that return as soon as they find a mismatch |
