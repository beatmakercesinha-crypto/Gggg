import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import {
  AudioEnvelopeFrame,
  BeatNote,
  LANE_COUNT,
  LANE_THEMES,
  NoteType,
} from './types';
import {
  createHexGridTexture,
  createHighwayTrackTexture,
  createKeyBadgeTexture,
  createStarburstFlareTexture,
} from './highwayTextures';

const LANE_WIDTH = 2.05;
const HIGHWAY_WIDTH = LANE_WIDTH * LANE_COUNT;
const HIGHWAY_LENGTH = 88;
const HIT_Z = 2.0;
const SPAWN_Z = -68;
const DESPAWN_Z = 8.5;
const HIGHWAY_CENTER_Z = -34;

// Pre-allocated math temps to keep render loop 100% GC-free
const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();
const _tmpColorA = new THREE.Color();
const _tmpColorB = new THREE.Color();

interface PooledNoteVisual {
  group: THREE.Group;
  laneVariants: THREE.Group[]; // 0=chevron, 1=diamond, 2=hex, 3=bar
  bodyMat: THREE.MeshPhysicalMaterial;
  edgeMat: THREE.MeshBasicMaterial;
  holdMesh: THREE.Mesh;
  holdMat: THREE.MeshBasicMaterial;
  glowHalo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  activeLane: number;
  noteId: number;
}

interface ShardParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  rotVel: THREE.Vector3;
  scale: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

interface SparkParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  length: number;
  thickness: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

interface ShockwaveRipple {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  life: number;
  maxLife: number;
  baseScale: number;
  maxScale: number;
}

interface HighwaySweepBar {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  z: number;
  speed: number;
}

interface ReceptorRig {
  group: THREE.Group;
  padMat: THREE.MeshStandardMaterial;
  frameMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  beamMat: THREE.MeshBasicMaterial;
  beamMesh: THREE.Mesh;
  flash: number;
  press: number;
}

export interface SceneAudioState {
  envelope: AudioEnvelopeFrame;
  spectrum: Float32Array;
  bpm: number;
  dropIntensity: number; // 0..1 smoothed
  beatPulse: number; // 0..1 decaying kick beat pulse
  snareFlash: number; // 0..1 decaying snare flash
  hihatSpark: number; // 0..1 decaying hi-hat accent
  isDrop: boolean;
  playing: boolean;
  songTime: number;
  highwaySpeed: number; // units per second
  timeScale: number; // hitstop micro-dip if any
}

export class HighwayScene {
  readonly container: HTMLElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly isSoftwareGl: boolean;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  private highwayMat!: THREE.MeshPhysicalMaterial;
  private highwayTex!: THREE.CanvasTexture;
  private hexMat!: THREE.MeshStandardMaterial;
  private hexTex!: THREE.CanvasTexture;
  private leftRailMat!: THREE.MeshBasicMaterial;
  private rightRailMat!: THREE.MeshBasicMaterial;
  private hitLineMat!: THREE.MeshBasicMaterial;
  private skyMat!: THREE.ShaderMaterial;
  private starburstSprite!: THREE.Sprite;
  private starburstMat!: THREE.SpriteMaterial;
  private keyLight!: THREE.DirectionalLight;
  private rimLight!: THREE.PointLight;
  private hitZoneLight!: THREE.PointLight;

  private receptors: ReceptorRig[] = [];
  private tunnelRings: THREE.Mesh[] = [];
  private tunnelRingMats: THREE.MeshBasicMaterial[] = [];
  private eqPillarsLeft: THREE.Mesh[] = [];
  private eqPillarsRight: THREE.Mesh[] = [];
  private eqMatsLeft: THREE.MeshBasicMaterial[] = [];
  private eqMatsRight: THREE.MeshBasicMaterial[] = [];

  // Speed streaks instanced mesh
  private streaksMesh!: THREE.InstancedMesh;
  private streakCount = 140;
  private streakData: Array<{ angle: number; radius: number; z: number; speed: number; len: number; hue: number }> = [];

  // Note visual pool
  private notePool: PooledNoteVisual[] = [];
  private activeNoteVisuals = new Map<number, PooledNoteVisual>();

  // Custom Particle Explosion Systems (pooled, zero-GC)
  private readonly maxShards = 340;
  private shardMesh!: THREE.InstancedMesh;
  private shards: ShardParticle[] = [];
  private shardCursor = 0;

  private readonly maxSparks = 280;
  private sparkMesh!: THREE.InstancedMesh;
  private sparks: SparkParticle[] = [];
  private sparkCursor = 0;

  // Shockwave Ripples pool (custom GLSL concentric plasma rings)
  private ripples: ShockwaveRipple[] = [];
  private rippleCursor = 0;

  // Full-highway sweep shockwave bars (for heavy kick / bass / drop hits)
  private sweepBars: HighwaySweepBar[] = [];
  private sweepCursor = 0;

  // Smooth camera and atmosphere states
  private baseCamPos = new THREE.Vector3(0, 5.15, 9.6);
  private camLookTarget = new THREE.Vector3(0, 1.35, -18);
  private shakeAmp = 0;
  private hitstopTimer = 0;
  private scrollOffset = 0;
  private hexScrollOffset = 0;
  private tunnelPhase = 0;
  private elapsedClock = 0;
  private isWideMode = false;

  // Shared disposables
  private disposables: Array<{ dispose: () => void }> = [];

  constructor(container: HTMLElement) {
    this.container = container;

    // Software WebGL guard from renderer string (rendering cost only — identical scene content)
    this.isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x05030d);
    this.scene.fog = new THREE.FogExp2(0x070416, 0.0155);

    this.camera = new THREE.PerspectiveCamera(this.computeFov(w / h), w / h, 0.1, 240);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(this.camLookTarget);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = false;
    container.appendChild(this.renderer.domElement);

    // Studio RoomEnvironment reflection map for metallic bezels and glossy obsidian highway
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.disposables.push(envTex);
    pmrem.dispose();

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    this.buildLighting();
    this.buildSkyDome();
    this.buildHexFloor(maxAniso);
    this.buildHighway(maxAniso);
    this.buildReceptors();
    this.buildWarpTunnel();
    this.buildEqualizerPillars();
    this.buildStarburstHorizon();
    this.buildSpeedStreaks();
    this.buildNotePool(68);
    this.buildParticlePools();
    this.buildShockwavePools();

    // Post-processing bloom on hardware GPUs
    if (!this.isSoftwareGl) {
      const composer = new EffectComposer(this.renderer);
      composer.addPass(new RenderPass(this.scene, this.camera));
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(Math.floor(w * 0.5), Math.floor(h * 0.5)),
        0.58,
        0.48,
        0.42
      );
      composer.addPass(bloom);
      this.composer = composer;
      this.bloomPass = bloom;
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private computeFov(aspect: number): number {
    // Portrait 9:16 needs a taller FOV so all 4 lanes sit comfortably wide in the lower frame
    if (aspect < 0.72) return 76;
    if (aspect < 1.0) return 68;
    return 56;
  }

  setWideMode(wide: boolean): void {
    this.isWideMode = wide;
    this.resize();
  }

  private buildLighting(): void {
    const hemi = new THREE.HemisphereLight(0x88b4ff, 0x2a0f44, 0.85);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight(0xfff1dc, 1.45);
    this.keyLight.position.set(6, 18, 12);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.PointLight(0x00f0ff, 26, 75, 1.4);
    this.rimLight.position.set(0, 7, -42);
    this.scene.add(this.rimLight);

    this.hitZoneLight = new THREE.PointLight(0xff2bd6, 18, 28, 1.6);
    this.hitZoneLight.position.set(0, 3.2, HIT_Z + 1.2);
    this.scene.add(this.hitZoneLight);
  }

  private buildSkyDome(): void {
    const skyGeo = new THREE.SphereGeometry(160, 32, 24);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uDrop: { value: 0 },
        uBass: { value: 0 },
        uSnare: { value: 0 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vDir;
        uniform float uTime;
        uniform float uDrop;
        uniform float uBass;
        uniform float uSnare;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);

          vec3 zenith = vec3(0.025, 0.015, 0.075);
          vec3 midCyan = vec3(0.04, 0.14, 0.28);
          vec3 midMag = vec3(0.24, 0.04, 0.30);

          float angle = atan(d.x, -d.z);
          float n1 = noise(vec2(angle * 2.4 + uTime * 0.03, d.y * 4.5 - uTime * 0.04));
          float n2 = noise(vec2(angle * 5.0 - uTime * 0.05, d.y * 7.0 + uTime * 0.03));
          float nebula = smoothstep(0.28, 0.85, n1 * 0.65 + n2 * 0.35);

          vec3 col = mix(zenith, mix(midCyan, midMag, 0.45 + 0.35 * sin(angle * 1.5 + uDrop * 1.2)), nebula * (0.48 + uBass * 0.28 + uDrop * 0.35));

          // Glowing cosmic horizon band
          float horizonBand = exp(-abs(d.y + 0.04) * 7.5);
          vec3 hCol = mix(vec3(0.0, 0.72, 1.0), vec3(1.0, 0.18, 0.82), 0.35 + uDrop * 0.5);
          col += hCol * horizonBand * (0.34 + uBass * 0.28 + uSnare * 0.42);

          // Crisp twinkling starfield
          vec2 starUv = vec2(angle * 38.0, d.y * 92.0);
          vec2 cell = floor(starUv);
          vec2 local = fract(starUv) - 0.5;
          float rnd = hash(cell);
          if (rnd > 0.94 && d.y > -0.1) {
            float starDist = length(local);
            float twinkle = 0.6 + 0.4 * sin(uTime * 3.0 + rnd * 120.0);
            float spark = smoothstep(0.22, 0.02, starDist) * twinkle;
            vec3 starCol = mix(vec3(0.7, 0.95, 1.0), vec3(1.0, 0.72, 0.98), fract(rnd * 17.3));
            col += starCol * spark * (0.9 + uDrop * 0.4);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const sky = new THREE.Mesh(skyGeo, this.skyMat);
    this.scene.add(sky);
    this.disposables.push(skyGeo, this.skyMat);
  }

  private buildHexFloor(maxAniso: number): void {
    this.hexTex = createHexGridTexture(maxAniso);
    const floorGeo = new THREE.PlaneGeometry(96, 130);
    this.hexMat = new THREE.MeshStandardMaterial({
      map: this.hexTex,
      emissiveMap: this.hexTex,
      emissive: new THREE.Color(0x00f0ff),
      emissiveIntensity: 0.42,
      roughness: 0.28,
      metalness: 0.75,
    });
    const floor = new THREE.Mesh(floorGeo, this.hexMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -0.32, HIGHWAY_CENTER_Z);
    this.scene.add(floor);
    this.disposables.push(floorGeo, this.hexMat, this.hexTex);
  }

  private buildHighway(maxAniso: number): void {
    this.highwayTex = createHighwayTrackTexture(maxAniso);
    const deckGeo = new THREE.BoxGeometry(HIGHWAY_WIDTH, 0.26, HIGHWAY_LENGTH);
    this.highwayMat = new THREE.MeshPhysicalMaterial({
      map: this.highwayTex,
      emissiveMap: this.highwayTex,
      emissive: new THREE.Color(0x4568ff),
      emissiveIntensity: 0.65,
      roughness: 0.14,
      metalness: 0.65,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
    });
    const deck = new THREE.Mesh(deckGeo, this.highwayMat);
    deck.position.set(0, -0.13, HIGHWAY_CENTER_Z);
    this.scene.add(deck);
    this.disposables.push(deckGeo, this.highwayMat, this.highwayTex);

    // Metallic bevel side skirts
    const skirtGeo = new THREE.BoxGeometry(0.32, 0.46, HIGHWAY_LENGTH);
    const skirtMat = new THREE.MeshStandardMaterial({
      color: 0x161233,
      roughness: 0.35,
      metalness: 0.9,
    });
    const leftSkirt = new THREE.Mesh(skirtGeo, skirtMat);
    leftSkirt.position.set(-HIGHWAY_WIDTH / 2 - 0.16, -0.06, HIGHWAY_CENTER_Z);
    const rightSkirt = new THREE.Mesh(skirtGeo, skirtMat);
    rightSkirt.position.set(HIGHWAY_WIDTH / 2 + 0.16, -0.06, HIGHWAY_CENTER_Z);
    this.scene.add(leftSkirt, rightSkirt);
    this.disposables.push(skirtGeo, skirtMat);

    // Glowing edge neon rails (Purple Left, Magenta Right)
    const railGeo = new THREE.BoxGeometry(0.12, 0.17, HIGHWAY_LENGTH);
    this.leftRailMat = new THREE.MeshBasicMaterial({ color: 0xa855f7 });
    this.rightRailMat = new THREE.MeshBasicMaterial({ color: 0xff2bd6 });
    const leftRail = new THREE.Mesh(railGeo, this.leftRailMat);
    leftRail.position.set(-HIGHWAY_WIDTH / 2 - 0.08, 0.22, HIGHWAY_CENTER_Z);
    const rightRail = new THREE.Mesh(railGeo, this.rightRailMat);
    rightRail.position.set(HIGHWAY_WIDTH / 2 + 0.08, 0.22, HIGHWAY_CENTER_Z);
    this.scene.add(leftRail, rightRail);
    this.disposables.push(railGeo, this.leftRailMat, this.rightRailMat);

    // Bright Foreground Hit Line
    const hitLineGeo = new THREE.BoxGeometry(HIGHWAY_WIDTH + 0.65, 0.07, 0.18);
    this.hitLineMat = new THREE.MeshBasicMaterial({ color: 0xcff6ff });
    const hitLine = new THREE.Mesh(hitLineGeo, this.hitLineMat);
    hitLine.position.set(0, 0.045, HIT_Z + 0.62);
    this.scene.add(hitLine);
    this.disposables.push(hitLineGeo, this.hitLineMat);
  }

  private buildReceptors(): void {
    const outerFrameGeo = new THREE.BoxGeometry(LANE_WIDTH * 0.86, 0.12, 1.02);
    const padGeo = new THREE.BoxGeometry(LANE_WIDTH * 0.72, 0.09, 0.82);
    const beamGeo = new THREE.PlaneGeometry(LANE_WIDTH * 0.78, 8.5);
    const badgeGeo = new THREE.PlaneGeometry(0.56, 0.56);

    for (let i = 0; i < LANE_COUNT; i++) {
      const theme = LANE_THEMES[i];
      const group = new THREE.Group();
      const x = (i - (LANE_COUNT - 1) / 2) * LANE_WIDTH;
      group.position.set(x, 0.02, HIT_Z);

      // Part 1: Chamfered metallic outer casing
      const frameMat = new THREE.MeshStandardMaterial({
        color: 0x1e1938,
        emissive: new THREE.Color(theme.color),
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.9,
      });
      const outer = new THREE.Mesh(outerFrameGeo, frameMat);
      outer.position.y = 0.04;
      group.add(outer);

      // Part 2: Illuminated inner receptor pad
      const padMat = new THREE.MeshStandardMaterial({
        color: 0x09061a,
        emissive: new THREE.Color(theme.color),
        emissiveIntensity: 0.35,
        roughness: 0.18,
        metalness: 0.3,
      });
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.y = 0.09;
      group.add(pad);

      // Part 3: Raised luminous lane-matched silhouette outline halo
      const ringMat = new THREE.MeshBasicMaterial({
        color: theme.color,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      let laneRimGeo: THREE.BufferGeometry;
      if (i === 0) {
        // Chevron arrow outline
        const cs = new THREE.Shape();
        cs.moveTo(0, 0.56);
        cs.lineTo(0.58, -0.14);
        cs.lineTo(0.58, -0.44);
        cs.lineTo(0, 0.24);
        cs.lineTo(-0.58, -0.44);
        cs.lineTo(-0.58, -0.14);
        cs.closePath();
        const hole = new THREE.Path();
        hole.moveTo(0, 0.42);
        hole.lineTo(0.45, -0.1);
        hole.lineTo(0.45, -0.25);
        hole.lineTo(0, 0.28);
        hole.lineTo(-0.45, -0.25);
        hole.lineTo(-0.45, -0.1);
        hole.closePath();
        cs.holes.push(hole);
        laneRimGeo = new THREE.ShapeGeometry(cs);
      } else if (i === 1) {
        // Diamond outline
        laneRimGeo = new THREE.RingGeometry(0.45, 0.58, 4);
      } else if (i === 2) {
        // Hexagon outline
        laneRimGeo = new THREE.RingGeometry(0.44, 0.57, 6);
      } else {
        // Sleek precision bar frame
        laneRimGeo = new THREE.RingGeometry(0.48, 0.58, 4);
      }
      const rim = new THREE.Mesh(laneRimGeo, ringMat);
      rim.rotation.x = -Math.PI / 2;
      if (i === 1) rim.rotation.z = 0;
      else if (i === 2) rim.rotation.z = Math.PI / 6;
      else if (i === 3) {
        rim.rotation.z = Math.PI / 4;
        rim.scale.set(1.42, 0.72, 1);
      }
      rim.position.y = 0.145;
      group.add(rim);
      this.disposables.push(laneRimGeo);

      // Part 4: Vertical key badge decal on front skirt
      const badgeTex = createKeyBadgeTexture(theme.keyLabel, theme.hex);
      const badgeMat = new THREE.MeshBasicMaterial({
        map: badgeTex,
        transparent: true,
        opacity: 0.92,
      });
      const badge = new THREE.Mesh(badgeGeo, badgeMat);
      badge.rotation.x = -Math.PI / 2.2;
      badge.position.set(0, 0.15, 0.56);
      group.add(badge);

      // Part 5: Hit flare light column rising upward on press/hit
      const beamMat = new THREE.MeshBasicMaterial({
        color: theme.color,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.set(0, 4.1, -0.1);
      group.add(beam);

      this.scene.add(group);
      this.receptors.push({
        group,
        padMat,
        frameMat,
        ringMat,
        beamMat,
        beamMesh: beam,
        flash: 0,
        press: 0,
      });
      this.disposables.push(frameMat, padMat, ringMat, badgeTex, badgeMat, beamMat);
    }

    this.disposables.push(outerFrameGeo, padGeo, beamGeo, badgeGeo);
  }

  private buildWarpTunnel(): void {
    const ringCount = 18;
    const ringGeo = new THREE.TorusGeometry(13.5, 0.095, 10, 64);
    for (let i = 0; i < ringCount; i++) {
      const isCyan = i % 2 === 0;
      const mat = new THREE.MeshBasicMaterial({
        color: isCyan ? 0x00f0ff : 0xc039ff,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, mat);
      const z = -i * 5.2 + 4;
      ring.position.set(0, 4.4, z);
      this.scene.add(ring);
      this.tunnelRings.push(ring);
      this.tunnelRingMats.push(mat);
      this.disposables.push(mat);
    }
    this.disposables.push(ringGeo);
  }

  private buildEqualizerPillars(): void {
    const count = 16;
    const geo = new THREE.BoxGeometry(0.68, 1.0, 0.68);
    // Shift geometry pivot to bottom-center so pillars grow strictly upward from the deck
    geo.translate(0, 0.5, 0);

    for (let i = 0; i < count; i++) {
      const z = -2 - i * 4.2;
      const xOffset = HIGHWAY_WIDTH / 2 + 2.4 + (i % 2) * 1.15;

      const hueL = i % 3 === 0 ? 0xa855f7 : i % 3 === 1 ? 0x00d4ff : 0x7c3aed;
      const hueR = i % 3 === 0 ? 0xff2bd6 : i % 3 === 1 ? 0x00d4ff : 0xa855f7;

      const matL = new THREE.MeshBasicMaterial({
        color: hueL,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
      });
      const matR = new THREE.MeshBasicMaterial({
        color: hueR,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
      });

      const left = new THREE.Mesh(geo, matL);
      left.position.set(-xOffset, -0.22, z);
      left.scale.set(1, 1.6, 1);

      const right = new THREE.Mesh(geo, matR);
      right.position.set(xOffset, -0.22, z);
      right.scale.set(1, 1.6, 1);

      this.scene.add(left, right);
      this.eqPillarsLeft.push(left);
      this.eqPillarsRight.push(right);
      this.eqMatsLeft.push(matL);
      this.eqMatsRight.push(matR);
      this.disposables.push(matL, matR);
    }
    this.disposables.push(geo);
  }

  private buildStarburstHorizon(): void {
    const tex = createStarburstFlareTexture();
    this.starburstMat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.starburstSprite = new THREE.Sprite(this.starburstMat);
    this.starburstSprite.position.set(0, 3.6, -78);
    this.starburstSprite.scale.set(34, 34, 1);
    this.scene.add(this.starburstSprite);
    this.disposables.push(tex, this.starburstMat);
  }

  private buildSpeedStreaks(): void {
    const geo = new THREE.BoxGeometry(0.055, 0.055, 3.8);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.streaksMesh = new THREE.InstancedMesh(geo, mat, this.streakCount);
    this.streaksMesh.frustumCulled = false;

    for (let i = 0; i < this.streakCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 8.5 + Math.random() * 17;
      const z = -85 + Math.random() * 95;
      const speed = 18 + Math.random() * 28;
      const len = 0.7 + Math.random() * 1.5;
      const hue = Math.random() < 0.5 ? 0x00f0ff : Math.random() < 0.8 ? 0xff2bd6 : 0xffffff;
      this.streakData.push({ angle, radius, z, speed, len, hue });
      _color.setHex(hue);
      this.streaksMesh.setColorAt(i, _color);
    }
    this.streaksMesh.instanceColor!.needsUpdate = true;
    this.scene.add(this.streaksMesh);
    this.disposables.push(geo, mat);
  }

  private buildNotePool(size: number): void {
    // Lane 0: Extruded forward-pointing Chevron arrow prism
    const chevronShape = new THREE.Shape();
    chevronShape.moveTo(0, 0.44);
    chevronShape.lineTo(0.62, -0.18);
    chevronShape.lineTo(0.62, -0.44);
    chevronShape.lineTo(0, 0.14);
    chevronShape.lineTo(-0.62, -0.44);
    chevronShape.lineTo(-0.62, -0.18);
    chevronShape.closePath();

    const chevronBaseGeo = new THREE.ExtrudeGeometry(chevronShape, {
      depth: 0.11,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    chevronBaseGeo.rotateX(Math.PI / 2);

    const chevronBodyGeo = new THREE.ExtrudeGeometry(chevronShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.02,
      bevelSegments: 2,
    });
    chevronBodyGeo.rotateX(Math.PI / 2);
    chevronBodyGeo.scale(0.84, 1, 0.84);

    const chevronEdgeGeo = new THREE.ExtrudeGeometry(chevronShape, {
      depth: 0.05,
      bevelEnabled: false,
    });
    chevronEdgeGeo.rotateX(Math.PI / 2);
    chevronEdgeGeo.scale(0.56, 1, 0.42);

    // Lane 1: Faceted beveled Diamond crystal
    const diamondShape = new THREE.Shape();
    diamondShape.moveTo(0, 0.52);
    diamondShape.lineTo(0.56, 0);
    diamondShape.lineTo(0, -0.52);
    diamondShape.lineTo(-0.56, 0);
    diamondShape.closePath();

    const diamondBaseGeo = new THREE.ExtrudeGeometry(diamondShape, {
      depth: 0.11,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.035,
      bevelSegments: 2,
    });
    diamondBaseGeo.rotateX(Math.PI / 2);

    const diamondBodyGeo = new THREE.ExtrudeGeometry(diamondShape, {
      depth: 0.26,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    diamondBodyGeo.rotateX(Math.PI / 2);
    diamondBodyGeo.scale(0.8, 1, 0.8);

    const diamondEdgeGeo = new THREE.OctahedronGeometry(0.18, 0);
    diamondEdgeGeo.scale(1.1, 0.55, 1.1);

    // Lane 2: Beveled Hexagon core
    const hexShape = new THREE.Shape();
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 3) * k + Math.PI / 6;
      const hx = Math.cos(a) * 0.56;
      const hy = Math.sin(a) * 0.52;
      if (k === 0) hexShape.moveTo(hx, hy);
      else hexShape.lineTo(hx, hy);
    }
    hexShape.closePath();

    const hexBaseGeo = new THREE.ExtrudeGeometry(hexShape, {
      depth: 0.11,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    hexBaseGeo.rotateX(Math.PI / 2);

    const hexBodyGeo = new THREE.ExtrudeGeometry(hexShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.035,
      bevelSize: 0.025,
      bevelSegments: 2,
    });
    hexBodyGeo.rotateX(Math.PI / 2);
    hexBodyGeo.scale(0.82, 1, 0.82);

    const hexEdgeGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.06, 6);

    // Lane 3: Sleek Precision Bar beveled tile
    const barBaseGeo = new THREE.BoxGeometry(LANE_WIDTH * 0.86, 0.12, 0.48);
    const barBodyGeo = new THREE.BoxGeometry(LANE_WIDTH * 0.78, 0.24, 0.34);
    const barEdgeGeo = new THREE.BoxGeometry(LANE_WIDTH * 0.8, 0.075, 0.1);

    const haloGeo = new THREE.PlaneGeometry(LANE_WIDTH * 1.05, 1.3);
    const holdGeo = new THREE.BoxGeometry(LANE_WIDTH * 0.26, 0.09, 1.0);
    // Pivot hold ribbon from z=0 backward toward -Z so scaling Z extends cleanly behind the note head
    holdGeo.translate(0, 0, -0.5);

    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x0d091f,
      roughness: 0.2,
      metalness: 0.92,
    });
    this.disposables.push(
      chevronBaseGeo,
      chevronBodyGeo,
      chevronEdgeGeo,
      diamondBaseGeo,
      diamondBodyGeo,
      diamondEdgeGeo,
      hexBaseGeo,
      hexBodyGeo,
      hexEdgeGeo,
      barBaseGeo,
      barBodyGeo,
      barEdgeGeo,
      haloGeo,
      holdGeo,
      baseMat
    );

    const baseGeos = [chevronBaseGeo, diamondBaseGeo, hexBaseGeo, barBaseGeo];
    const bodyGeos = [chevronBodyGeo, diamondBodyGeo, hexBodyGeo, barBodyGeo];
    const edgeGeos = [chevronEdgeGeo, diamondEdgeGeo, hexEdgeGeo, barEdgeGeo];

    for (let i = 0; i < size; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const bodyMat = new THREE.MeshPhysicalMaterial({
        color: 0x00f0ff,
        emissive: new THREE.Color(0x00f0ff),
        emissiveIntensity: 1.15,
        roughness: 0.12,
        metalness: 0.18,
        clearcoat: 1.0,
      });
      const edgeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

      const laneVariants: THREE.Group[] = [];
      for (let l = 0; l < 4; l++) {
        const variant = new THREE.Group();
        variant.visible = l === 0;

        const base = new THREE.Mesh(baseGeos[l], baseMat);
        base.position.y = l === 3 ? 0.06 : 0.13;
        variant.add(base);

        const body = new THREE.Mesh(bodyGeos[l], bodyMat);
        body.position.y = l === 3 ? 0.22 : 0.34;
        variant.add(body);

        const edge = new THREE.Mesh(edgeGeos[l], edgeMat);
        if (l === 0) {
          edge.position.set(0, 0.39, -0.02);
        } else if (l === 1) {
          edge.position.set(0, 0.43, 0);
        } else if (l === 2) {
          edge.position.set(0, 0.39, 0);
        } else {
          edge.position.set(0, 0.35, 0.09);
        }
        variant.add(edge);

        group.add(variant);
        laneVariants.push(variant);
      }

      // Ground reflection glow halo directly beneath note
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const glowHalo = new THREE.Mesh(haloGeo, haloMat);
      glowHalo.rotation.x = -Math.PI / 2;
      glowHalo.position.y = 0.025;
      group.add(glowHalo);

      // Sustain ribbon tail (for sustained bass/808 holds)
      const holdMat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
      });
      const holdMesh = new THREE.Mesh(holdGeo, holdMat);
      holdMesh.position.y = 0.16;
      holdMesh.visible = false;
      group.add(holdMesh);

      this.scene.add(group);
      this.notePool.push({
        group,
        laneVariants,
        bodyMat,
        edgeMat,
        holdMesh,
        holdMat,
        glowHalo,
        haloMat,
        activeLane: 0,
        noteId: -1,
      });
      this.disposables.push(bodyMat, edgeMat, haloMat, holdMat);
    }
  }

  private buildParticlePools(): void {
    // 1. Tumbling holographic crystal shards
    const shardGeo = new THREE.BoxGeometry(0.18, 0.18, 0.06);
    const shardMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shardMesh = new THREE.InstancedMesh(shardGeo, shardMat, this.maxShards);
    this.shardMesh.frustumCulled = false;
    this.shardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < this.maxShards; i++) {
      this.shards.push({
        active: false,
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        scale: 0,
        life: 0,
        maxLife: 1,
        color: new THREE.Color(0xffffff),
      });
      _mat4.makeScale(0, 0, 0);
      this.shardMesh.setMatrixAt(i, _mat4);
      this.shardMesh.setColorAt(i, _color.setHex(0xffffff));
    }
    this.scene.add(this.shardMesh);

    // 2. High-velocity elongated spark streaks
    const sparkGeo = new THREE.BoxGeometry(0.055, 0.45, 0.055);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    for (let i = 0; i < this.maxSparks; i++) {
      this.sparks.push({
        active: false,
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        length: 1,
        thickness: 1,
        life: 0,
        maxLife: 1,
        color: new THREE.Color(0xffffff),
      });
      _mat4.makeScale(0, 0, 0);
      this.sparkMesh.setMatrixAt(i, _mat4);
      this.sparkMesh.setColorAt(i, _color.setHex(0xffffff));
    }
    this.scene.add(this.sparkMesh);
    this.disposables.push(shardGeo, shardMat, sparkGeo, sparkMat);
  }

  private buildShockwavePools(): void {
    // Custom GLSL concentric double-ring plasma shockwave ripples at hit receptors
    const rippleGeo = new THREE.PlaneGeometry(2.8, 2.8);
    const rippleCount = 14;
    for (let i = 0; i < rippleCount; i++) {
      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uColor: { value: new THREE.Color(0x00f0ff) },
          uAccent: { value: new THREE.Color(0xffffff) },
          uProgress: { value: 1.0 },
          uIntensity: { value: 1.0 },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: `
          varying vec2 vUv;
          uniform vec3 uColor;
          uniform vec3 uAccent;
          uniform float uProgress;
          uniform float uIntensity;

          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);
            float outerR = mix(0.18, 0.96, uProgress);
            float innerR = mix(0.06, 0.62, uProgress);
            float ringW = mix(0.13, 0.04, uProgress);

            float ring1 = smoothstep(ringW, 0.0, abs(r - outerR));
            float ring2 = smoothstep(ringW * 0.65, 0.0, abs(r - innerR)) * 0.72;
            float coreGlow = smoothstep(0.45, 0.0, r) * (1.0 - uProgress) * 0.65;

            float fade = pow(1.0 - uProgress, 1.35);
            float alpha = clamp((ring1 + ring2 + coreGlow) * fade * uIntensity, 0.0, 1.0);
            if (alpha < 0.01) discard;

            vec3 col = mix(uColor, uAccent, clamp(ring1 * 0.75 + coreGlow, 0.0, 1.0));
            gl_FragColor = vec4(col * (1.2 + uIntensity * 0.35), alpha);
          }
        `,
      });
      const mesh = new THREE.Mesh(rippleGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(0, 0.08, HIT_Z);
      mesh.visible = false;
      this.scene.add(mesh);
      this.ripples.push({
        active: false,
        mesh,
        mat,
        life: 0,
        maxLife: 0.45,
        baseScale: 0.75,
        maxScale: 2.2,
      });
      this.disposables.push(mat);
    }

    // Full-highway sweeping horizontal shockwave pulse bars for bass/drop impacts
    const sweepGeo = new THREE.PlaneGeometry(HIGHWAY_WIDTH + 1.4, 0.52);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(sweepGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(0, 0.07, HIT_Z);
      mesh.visible = false;
      this.scene.add(mesh);
      this.sweepBars.push({
        active: false,
        mesh,
        mat,
        life: 0,
        maxLife: 0.55,
        z: HIT_Z,
        speed: 36,
      });
      this.disposables.push(mat);
    }

    this.disposables.push(rippleGeo, sweepGeo);
  }

  /**
   * Triggers custom particle explosions + glowing shockwave ripples
   * scaled directly by bass impact energy, note type, and active musical drop.
   */
  triggerHitEffect(
    lane: number,
    noteType: NoteType,
    intensity: number,
    bassEnergy: number,
    isDrop: boolean,
    accuracyFactor: number // 1.0 = PERFECT, 0.78 = GREAT, 0.55 = GOOD
  ): void {
    const theme = LANE_THEMES[lane] ?? LANE_THEMES[0];
    const x = (lane - (LANE_COUNT - 1) / 2) * LANE_WIDTH;
    const dropBoost = isDrop ? 1.55 : 1.0;
    const bassBoost = 1.0 + bassEnergy * 0.85;
    const totalPower = Math.max(0.45, intensity * accuracyFactor * dropBoost * bassBoost);

    // Receptor visual flash
    const rec = this.receptors[lane];
    if (rec) {
      rec.flash = Math.min(1.4, 0.85 * accuracyFactor + (isDrop ? 0.35 : 0));
      rec.press = 1.0;
    }

    // Subtle tactile camera punch & brief micro-hitstop on massive kick/drop impacts
    if (noteType === 'kick' || noteType === 'bass') {
      this.shakeAmp = Math.min(0.28, this.shakeAmp + 0.08 * totalPower);
      if (isDrop && accuracyFactor >= 0.99 && bassEnergy > 0.6) {
        this.hitstopTimer = Math.max(this.hitstopTimer, 0.022);
      }
    } else if (noteType === 'snare') {
      this.shakeAmp = Math.min(0.24, this.shakeAmp + 0.06 * totalPower);
    }

    // 1. Spawn primary glowing shockwave ripple
    this.spawnRipple(x, HIT_Z, theme.color, isDrop ? 0xffffff : theme.color, totalPower, noteType === 'hihat' ? 0.32 : 0.48);

    // Secondary delayed-style larger bass/drop ripple for dramatic concentric depth
    if (noteType === 'kick' || noteType === 'bass' || (isDrop && accuracyFactor >= 0.95)) {
      this.spawnRipple(
        x,
        HIT_Z,
        isDrop ? 0xff2bd6 : 0xffffff,
        0xffffff,
        totalPower * 1.28,
        0.62
      );
      this.spawnSweepBar(isDrop ? 0xff2bd6 : theme.color, totalPower);
    }

    // 2. Spawn tumbling holographic shards scaled by bass + drop
    const baseShards = noteType === 'hihat' ? 8 : noteType === 'melody' ? 12 : 18;
    const shardCount = Math.min(44, Math.round(baseShards * totalPower * 0.72));
    for (let i = 0; i < shardCount; i++) {
      const p = this.shards[this.shardCursor];
      this.shardCursor = (this.shardCursor + 1) % this.maxShards;

      const spread = 0.75 + totalPower * 0.32;
      const angle = Math.random() * Math.PI * 2;
      const radialSpeed = (1.6 + Math.random() * 5.2) * spread;
      p.active = true;
      p.pos.set(x + (Math.random() - 0.5) * 0.65, 0.28 + Math.random() * 0.15, HIT_Z + (Math.random() - 0.5) * 0.4);
      p.vel.set(
        Math.cos(angle) * radialSpeed,
        (4.2 + Math.random() * 7.5) * (0.75 + totalPower * 0.3),
        Math.sin(angle) * radialSpeed * 0.7 - 1.5
      );
      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.rotVel.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
      p.scale = (0.7 + Math.random() * 1.15) * (0.85 + Math.min(0.65, totalPower * 0.25));
      p.maxLife = 0.42 + Math.random() * 0.44;
      p.life = 0;

      // Mix crisp white highlights with lane hue and magenta overdrive during drops
      if (i % 5 === 0) {
        p.color.setHex(0xffffff);
      } else if (isDrop && i % 3 === 0) {
        p.color.setHex(0xff55e0);
      } else {
        p.color.setHex(theme.color);
      }
    }

    // 3. Spawn high-velocity spark streaks erupting upward
    const baseSparks = noteType === 'hihat' ? 7 : 13;
    const sparkCount = Math.min(34, Math.round(baseSparks * totalPower * 0.75));
    for (let i = 0; i < sparkCount; i++) {
      const s = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.maxSparks;

      const angle = (Math.random() - 0.5) * Math.PI * 1.1;
      const spd = (6.5 + Math.random() * 9.5) * (0.75 + totalPower * 0.28);
      s.active = true;
      s.pos.set(x + (Math.random() - 0.5) * 0.5, 0.24, HIT_Z + (Math.random() - 0.5) * 0.35);
      s.vel.set(
        Math.sin(angle) * spd * 0.75,
        Math.abs(Math.cos(angle)) * spd + 2.5,
        (Math.random() - 0.5) * 4.0
      );
      s.length = (0.8 + Math.random() * 1.5) * (isDrop ? 1.3 : 1.0);
      s.thickness = 0.7 + Math.random() * 0.65;
      s.maxLife = 0.26 + Math.random() * 0.26;
      s.life = 0;
      s.color.setHex(i % 2 === 0 ? 0xffffff : theme.color);
    }
  }

  /**
   * Subtle continuous sparks while player holds an 808/bass sustain note.
   */
  triggerHoldSpark(lane: number, bassEnergy: number, isDrop: boolean): void {
    const theme = LANE_THEMES[lane] ?? LANE_THEMES[0];
    const x = (lane - (LANE_COUNT - 1) / 2) * LANE_WIDTH;
    const rec = this.receptors[lane];
    if (rec) rec.flash = Math.max(rec.flash, 0.68);

    const count = isDrop ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const s = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % this.maxSparks;
      s.active = true;
      s.pos.set(x + (Math.random() - 0.5) * 0.45, 0.26, HIT_Z + (Math.random() - 0.5) * 0.2);
      s.vel.set((Math.random() - 0.5) * 3.5, 5.2 + Math.random() * 4.5 + bassEnergy * 3.2, -1.5);
      s.length = 0.7 + Math.random() * 0.65;
      s.thickness = 0.75;
      s.maxLife = 0.22;
      s.life = 0;
      s.color.setHex(i === 0 ? 0xffffff : theme.color);
    }
  }

  setLanePressed(lane: number, pressed: boolean): void {
    const rec = this.receptors[lane];
    if (!rec) return;
    if (pressed) {
      rec.press = Math.max(rec.press, 0.85);
      rec.flash = Math.max(rec.flash, 0.42);
    }
  }

  private spawnRipple(
    x: number,
    z: number,
    colorHex: number,
    accentHex: number,
    power: number,
    duration: number
  ): void {
    const r = this.ripples[this.rippleCursor];
    this.rippleCursor = (this.rippleCursor + 1) % this.ripples.length;
    r.active = true;
    r.life = 0;
    r.maxLife = duration;
    r.baseScale = 0.68;
    r.maxScale = Math.min(3.4, 1.55 + power * 0.82);
    r.mesh.position.set(x, 0.08 + this.rippleCursor * 0.002, z);
    r.mesh.scale.set(r.baseScale, r.baseScale, 1);
    r.mesh.visible = true;
    r.mat.uniforms.uColor.value.setHex(colorHex);
    r.mat.uniforms.uAccent.value.setHex(accentHex);
    r.mat.uniforms.uProgress.value = 0;
    r.mat.uniforms.uIntensity.value = Math.min(1.6, 0.8 + power * 0.35);
  }

  private spawnSweepBar(colorHex: number, power: number): void {
    const b = this.sweepBars[this.sweepCursor];
    this.sweepCursor = (this.sweepCursor + 1) % this.sweepBars.length;
    b.active = true;
    b.life = 0;
    b.maxLife = 0.62;
    b.z = HIT_Z;
    b.speed = 38 + power * 18;
    b.mesh.position.set(0, 0.075 + this.sweepCursor * 0.002, HIT_Z);
    b.mesh.visible = true;
    b.mat.color.setHex(colorHex);
    b.mat.opacity = Math.min(0.85, 0.45 + power * 0.25);
  }

  syncNotes(notes: BeatNote[], songTime: number, highwaySpeed: number, isDrop: boolean): void {
    // Release any note visuals no longer visible or already completed
    for (const [noteId, vis] of this.activeNoteVisuals.entries()) {
      const n = notes.find((item) => item.id === noteId);
      if (!n) {
        vis.group.visible = false;
        vis.noteId = -1;
        this.activeNoteVisuals.delete(noteId);
        continue;
      }
      const tailEndZ = HIT_Z - (n.time + n.duration - songTime) * highwaySpeed;
      if ((n.hit && !n.holding) || (n.missed && tailEndZ > DESPAWN_Z) || tailEndZ > DESPAWN_Z) {
        vis.group.visible = false;
        vis.noteId = -1;
        this.activeNoteVisuals.delete(noteId);
      }
    }

    // Spawn/update notes within visible approach window
    const lookAheadSec = Math.abs(SPAWN_Z - HIT_Z) / highwaySpeed + 0.35;
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const dt = n.time - songTime;
      if (dt > lookAheadSec) break; // notes are sorted chronologically
      if (dt + n.duration < -0.55) continue;
      if (n.hit && !n.holding) continue;

      let vis = this.activeNoteVisuals.get(n.id);
      if (!vis) {
        vis = this.notePool.find((p) => p.noteId === -1);
        if (!vis) continue;
        vis.noteId = n.id;
        vis.group.visible = true;
        this.activeNoteVisuals.set(n.id, vis);

        const theme = LANE_THEMES[n.lane];
        const noteHex = n.type === 'hihat' ? 0xe0ffff : theme.color;
        vis.bodyMat.color.setHex(noteHex);
        vis.bodyMat.emissive.setHex(theme.color);
        vis.haloMat.color.setHex(theme.color);
        vis.holdMat.color.setHex(theme.color);

        // Toggle lane-specific custom 3D silhouette
        if (vis.activeLane !== n.lane) {
          vis.laneVariants[vis.activeLane].visible = false;
          vis.laneVariants[n.lane].visible = true;
          vis.activeLane = n.lane;
        }
      }

      const x = (n.lane - (LANE_COUNT - 1) / 2) * LANE_WIDTH;
      // Hold notes pin their front edge at HIT_Z while actively held
      const headZ = n.holding ? HIT_Z : HIT_Z - dt * highwaySpeed;
      const scaleMult = n.type === 'kick' ? 1.08 : n.type === 'hihat' ? 0.82 : 1.0;

      vis.group.position.set(x, 0.03, headZ);
      vis.group.scale.set(scaleMult, n.type === 'kick' ? 1.18 : 1.0, n.type === 'hihat' ? 0.72 : 1.0);

      // Visual intensity boost during drops or missed dim
      if (n.missed) {
        vis.bodyMat.emissiveIntensity = 0.25;
        vis.haloMat.opacity = 0.12;
      } else {
        vis.bodyMat.emissiveIntensity = (n.isDrop || isDrop ? 1.55 : 1.15) * (0.85 + n.intensity * 0.35);
        vis.haloMat.opacity = n.isDrop || isDrop ? 0.65 : 0.42;
      }

      // Sustain ribbon tail
      if (n.duration > 0.05) {
        const remainingDur = n.holding ? Math.max(0, n.time + n.duration - songTime) : n.duration;
        const tailLen = Math.max(0, remainingDur * highwaySpeed) / (n.type === 'hihat' ? 0.72 : 1.0);
        vis.holdMesh.visible = tailLen > 0.1;
        vis.holdMesh.scale.set(1, 1, tailLen);
        vis.holdMat.opacity = n.missed ? 0.18 : n.holding ? 0.92 : 0.68;
      } else {
        vis.holdMesh.visible = false;
      }
    }
  }

  clearActiveNotes(): void {
    for (const vis of this.activeNoteVisuals.values()) {
      vis.group.visible = false;
      vis.noteId = -1;
    }
    this.activeNoteVisuals.clear();
  }

  update(rawDt: number, state: SceneAudioState): void {
    const dt = Math.min(rawDt, 0.05);
    this.elapsedClock += dt;

    // Brief micro-hitstop dip on heavy drop kicks (never pauses audio!)
    let simDt = dt;
    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      simDt = dt * 0.42;
    }

    const env = state.envelope;
    const bass = env.bass;
    const kick = env.kick;
    const snare = Math.max(env.snare * 0.55, state.snareFlash);
    const hihat = Math.max(env.hihat * 0.6, state.hihatSpark);
    const drop = state.dropIntensity;

    // 1. Scroll highway & hex floor tightly in sync with actual BPM speed
    const speedFactor = state.playing ? state.highwaySpeed : 9.5;
    this.scrollOffset = (this.scrollOffset + speedFactor * simDt * 0.115) % 1;
    this.highwayTex.offset.y = this.scrollOffset;
    this.hexScrollOffset = (this.hexScrollOffset + speedFactor * simDt * 0.042) % 1;
    this.hexTex.offset.y = this.hexScrollOffset;

    // Pulse floor & highway glow on kick/bass & drops (Purple / Electric Blue / Magenta)
    this.highwayMat.emissiveIntensity = 0.56 + kick * 0.45 + drop * 0.52 + snare * 0.35;
    _tmpColorA.setHex(0x6d28d9);
    _tmpColorB.setHex(0xff2bd6);
    this.highwayMat.emissive.copy(_tmpColorA).lerp(_tmpColorB, drop * 0.62 + snare * 0.25);

    this.hexMat.emissiveIntensity = 0.38 + bass * 0.55 + drop * 0.62;
    _tmpColorA.setHex(0x00d4ff);
    _tmpColorB.setHex(0xa855f7);
    this.hexMat.emissive.copy(_tmpColorA).lerp(_tmpColorB, 0.35 + drop * 0.5);

    // Side rails & bright foreground hit line
    this.leftRailMat.color.setHex(0xa855f7).lerp(_tmpColorB.setHex(0xffffff), snare * 0.55);
    this.rightRailMat.color.setHex(0xff2bd6).lerp(_tmpColorA.setHex(0x00d4ff), snare * 0.45);
    this.hitLineMat.color.setHex(0x88e8ff).lerp(_tmpColorB.setHex(0xffffff), Math.min(1, state.beatPulse + snare));

    // Sky dome uniforms
    this.skyMat.uniforms.uTime.value = this.elapsedClock;
    this.skyMat.uniforms.uDrop.value = drop;
    this.skyMat.uniforms.uBass.value = Math.max(bass, kick);
    this.skyMat.uniforms.uSnare.value = snare;

    // 2. Dynamic Lights
    this.rimLight.intensity = 26 + kick * 24 + drop * 28 + snare * 20;
    this.rimLight.color.setHex(0x00d4ff).lerp(_tmpColorB.setHex(0xff2bd6), drop * 0.65);
    this.hitZoneLight.intensity = 16 + state.beatPulse * 16 + snare * 18;

    // 3. Concentric Neon Warp Tunnel Rings
    this.tunnelPhase += simDt * (state.playing ? 12 + drop * 14 + state.bpm * 0.04 : 6.5);
    const totalTunnelLen = this.tunnelRings.length * 5.2;
    for (let i = 0; i < this.tunnelRings.length; i++) {
      const ring = this.tunnelRings[i];
      const mat = this.tunnelRingMats[i];
      let z = ((-i * 5.2 + this.tunnelPhase) % totalTunnelLen);
      if (z < 0) z += totalTunnelLen;
      ring.position.z = z - totalTunnelLen + 10;
      const pulseScale = 1.0 + kick * 0.06 + drop * 0.05;
      ring.scale.set(pulseScale, pulseScale, 1);
      ring.rotation.z = this.elapsedClock * (i % 2 === 0 ? 0.14 : -0.14) * (1 + drop * 0.9);
      mat.opacity = 0.28 + drop * 0.34 + snare * 0.36 + (i % 2 === 0 ? kick * 0.18 : 0);
      if (i % 2 === 0) {
        mat.color.setHex(0x00f0ff).lerp(_tmpColorB.setHex(0xffffff), snare * 0.5);
      } else {
        mat.color.setHex(0xbd3dff).lerp(_tmpColorA.setHex(0xff2bd6), drop * 0.7);
      }
    }

    // 4. Flanking 32-Band Equalizer Light Pillars
    const spec = state.spectrum;
    for (let i = 0; i < this.eqPillarsLeft.length; i++) {
      const binVal = spec[i] ?? 0;
      const targetH = 0.9 + binVal * (9.5 + drop * 6.5) + kick * (i < 4 ? 2.4 : 0.4);
      const lP = this.eqPillarsLeft[i];
      const rP = this.eqPillarsRight[i];
      lP.scale.y = THREE.MathUtils.damp(lP.scale.y, targetH, 16, dt);
      rP.scale.y = THREE.MathUtils.damp(rP.scale.y, targetH * (0.9 + 0.18 * Math.sin(this.elapsedClock * 4 + i)), 16, dt);
      this.eqMatsLeft[i].opacity = 0.45 + binVal * 0.45 + drop * 0.12;
      this.eqMatsRight[i].opacity = 0.45 + binVal * 0.45 + drop * 0.12;
    }

    // 5. Starburst Horizon Flare
    const flareScale = 28 + kick * 16 + snare * 18 + drop * 15;
    this.starburstSprite.scale.set(
      THREE.MathUtils.damp(this.starburstSprite.scale.x, flareScale, 14, dt),
      THREE.MathUtils.damp(this.starburstSprite.scale.y, flareScale * 0.85, 14, dt),
      1
    );
    this.starburstMat.opacity = Math.min(1, 0.62 + kick * 0.25 + snare * 0.35 + drop * 0.22);

    // 6. Warp Speed Streaks (InstancedMesh)
    const streakBoost = (state.playing ? 1.0 + drop * 1.1 + hihat * 0.9 : 0.45);
    for (let i = 0; i < this.streakCount; i++) {
      const s = this.streakData[i];
      s.z += s.speed * streakBoost * simDt;
      if (s.z > 14) {
        s.z = -84 - Math.random() * 12;
      }
      const px = Math.cos(s.angle) * s.radius;
      const py = Math.sin(s.angle) * s.radius * 0.72 + 4.2;
      _pos.set(px, py, s.z);
      _quat.identity();
      _scale.set(1 + hihat * 0.6, 1 + hihat * 0.6, s.len * (1 + drop * 0.65 + hihat * 0.4));
      _mat4.compose(_pos, _quat, _scale);
      this.streaksMesh.setMatrixAt(i, _mat4);
    }
    this.streaksMesh.instanceMatrix.needsUpdate = true;

    // 7. Receptor Press & Column Flash Decay
    for (let i = 0; i < this.receptors.length; i++) {
      const r = this.receptors[i];
      r.flash = Math.max(0, r.flash - dt * 4.4);
      r.press = THREE.MathUtils.damp(r.press, 0, 18, dt);
      r.group.position.y = 0.02 - r.press * 0.045;
      r.padMat.emissiveIntensity = 0.3 + r.flash * 1.85;
      r.frameMat.emissiveIntensity = 0.42 + r.flash * 1.15;
      r.ringMat.opacity = 0.55 + Math.min(0.45, r.flash * 0.65);
      r.beamMat.opacity = Math.min(0.52, r.flash * 0.36);
      r.beamMesh.scale.set(1 + r.flash * 0.16, 0.75 + r.flash * 0.5, 1);
    }

    // 8. Update Custom Particle Explosions (Shards)
    for (let i = 0; i < this.maxShards; i++) {
      const p = this.shards[i];
      if (!p.active) continue;
      p.life += simDt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _mat4.makeScale(0, 0, 0);
        this.shardMesh.setMatrixAt(i, _mat4);
        continue;
      }
      const t = p.life / p.maxLife;
      p.vel.y -= 13.5 * simDt; // Crisp arcade gravity
      p.pos.addScaledVector(p.vel, simDt);
      p.rot.addScaledVector(p.rotVel, simDt);
      const s = p.scale * Math.pow(1 - t, 0.85);
      _euler.set(p.rot.x, p.rot.y, p.rot.z);
      _quat.setFromEuler(_euler);
      _scale.set(s, s, s);
      _mat4.compose(p.pos, _quat, _scale);
      this.shardMesh.setMatrixAt(i, _mat4);
      this.shardMesh.setColorAt(i, p.color);
    }
    this.shardMesh.instanceMatrix.needsUpdate = true;
    if (this.shardMesh.instanceColor) this.shardMesh.instanceColor.needsUpdate = true;

    // 9. Update High-Velocity Spark Streaks
    for (let i = 0; i < this.maxSparks; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      s.life += simDt;
      if (s.life >= s.maxLife) {
        s.active = false;
        _mat4.makeScale(0, 0, 0);
        this.sparkMesh.setMatrixAt(i, _mat4);
        continue;
      }
      const t = s.life / s.maxLife;
      s.vel.y -= 9.5 * simDt;
      s.pos.addScaledVector(s.vel, simDt);
      // Orient spark along velocity vector
      const angZ = Math.atan2(-s.vel.x, Math.max(0.01, s.vel.y));
      _euler.set(0, 0, angZ);
      _quat.setFromEuler(_euler);
      const fade = 1 - t;
      _scale.set(s.thickness * fade, s.length * (0.6 + fade * 0.8), s.thickness * fade);
      _mat4.compose(s.pos, _quat, _scale);
      this.sparkMesh.setMatrixAt(i, _mat4);
      this.sparkMesh.setColorAt(i, s.color);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;

    // 10. Update Glowing Shockwave Ripples
    for (let i = 0; i < this.ripples.length; i++) {
      const r = this.ripples[i];
      if (!r.active) continue;
      r.life += simDt;
      if (r.life >= r.maxLife) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = r.life / r.maxLife;
      const eased = 1 - Math.pow(1 - t, 3);
      const sc = THREE.MathUtils.lerp(r.baseScale, r.maxScale, eased);
      r.mesh.scale.set(sc, sc, 1);
      r.mat.uniforms.uProgress.value = eased;
    }

    // 11. Update Highway Sweep Shockwave Bars
    for (let i = 0; i < this.sweepBars.length; i++) {
      const b = this.sweepBars[i];
      if (!b.active) continue;
      b.life += simDt;
      if (b.life >= b.maxLife) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      const t = b.life / b.maxLife;
      b.z -= b.speed * simDt;
      b.mesh.position.z = b.z;
      b.mat.opacity = (1 - t) * 0.72;
    }

    // 12. Fixed Central Perspective with Beat-Synchronized Micro Pulses & Drop Zoom
    this.shakeAmp = Math.max(0, this.shakeAmp - dt * 1.45);
    const shakeX = (Math.random() - 0.5) * this.shakeAmp * 0.36;
    const shakeY = (Math.random() - 0.5) * this.shakeAmp * 0.28;
    const kickZoom = kick * 0.42 + drop * 0.52;

    this.camera.position.set(
      this.baseCamPos.x + shakeX,
      this.baseCamPos.y + shakeY - kick * 0.08,
      this.baseCamPos.z - kickZoom
    );
    this.camera.lookAt(this.camLookTarget);

    const targetFov = this.computeFov(this.camera.aspect) + kick * 2.2 + drop * 2.6 + snare * 1.1;
    if (Math.abs(this.camera.fov - targetFov) > 0.04) {
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 14, dt);
      this.camera.updateProjectionMatrix();
    }

    // Bloom pulse on drops & snares
    if (this.bloomPass) {
      this.bloomPass.strength = 0.5 + drop * 0.22 + snare * 0.16 + kick * 0.08;
    }
  }

  render(): void {
    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.fov = this.computeFov(this.camera.aspect);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer && this.bloomPass) {
      this.composer.setSize(w, h);
      this.bloomPass.resolution.set(Math.floor(w * 0.5), Math.floor(h * 0.5));
    }
    // Keep wide mode flag read so future tweaks remain clean
    void this.isWideMode;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
    this.composer?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
