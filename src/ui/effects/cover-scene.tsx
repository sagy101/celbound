import { createRoot, extend, useFrame } from "@react-three/fiber";
import {
  AmbientLight,
  BoxGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Texture,
} from "three";
import { useRef } from "react";
import { printJacket } from "./jacket";
import { stepPose, type CardPose } from "./card-physics";
extend({
  AmbientLight,
  BoxGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  Mesh,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
});

const pageLines: MeshStandardMaterial["onBeforeCompile"] = (shader) => {
  shader.vertexShader =
    "varying float pageDepth;\n" +
    shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\npageDepth = position.z;",
    );
  shader.fragmentShader =
    "varying float pageDepth;\n" +
    shader.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
  float layers = pageDepth * 24.0;
  float line = 0.5 + 0.5 * cos(6.28318 * layers);
  diffuseColor.rgb *= 1.0 - 0.48 * line * (1.0 - smoothstep(0.06, 0.50, fwidth(layers)));`,
    );
};
function Cover({
  pose,
  texture,
  stock,
  pulp,
  jacket,
  ratio,
  ready,
}: {
  pose: CardPose;
  texture: Texture;
  stock: string;
  pulp: string;
  jacket: ReturnType<typeof printJacket> | null;
  ratio: number;
  ready: () => void;
}) {
  const book = useRef<Group>(null);
  const front = useRef<Group>(null);
  const leaf = useRef<Group>(null);
  useFrame(({ invalidate }, delta) => {
    const moving = stepPose(pose, delta);
    // Right-bound volume. Lift only when the fore-edge turns towards the reader.
    if (book.current && front.current && leaf.current) {
      const angle = Math.min(0.52, Math.max(0, pose.y - 0.23));
      book.current.rotation.set(pose.x + 0.105, pose.y - 0.48, -0.052);
      // The spine advances on a left turn, the hinged jacket on a right turn.
      book.current.scale.setScalar(1 - Math.max(-0.12 * pose.y, 0.24 * angle));
      front.current.rotation.y = angle;
      leaf.current.visible = angle > 0.01;
      leaf.current.rotation.y = angle * 0.52;
    }
    if (moving) invalidate();
  });
  const width = Math.min(1.7, 2.49 * ratio),
    height = width / ratio;
  return (
    <>
      <ambientLight intensity={1.22} />
      <directionalLight position={[-3, 5, 4]} intensity={2.1} />
      <directionalLight position={[4, 1, 2]} intensity={0.65} />
      <group ref={book}>
        <mesh>
          <boxGeometry args={[1.69, 2.465, 0.245]} />
          <meshStandardMaterial color={pulp} roughness={0.95} onBeforeCompile={pageLines} />
        </mesh>
        <mesh position={[0, 0, -0.129]}>
          <boxGeometry args={[1.72, 2.52, 0.012]} />
          <meshStandardMaterial color={stock} roughness={0.55} />
        </mesh>
        <mesh position={[0.86, 0, 0]}>
          <cylinderGeometry args={[0.135, 0.135, 2.52, 32, 1, true, 0, Math.PI]} />
          <meshStandardMaterial
            color={jacket ? "white" : stock}
            map={jacket?.spine ?? null}
            roughness={0.42}
          />
        </mesh>
        <group ref={leaf} position={[0.845, 0, 0.122]}>
          <mesh position={[-0.845, 0, 0]}>
            <boxGeometry args={[1.69, 2.465, 0.004]} />
            <meshStandardMaterial color={pulp} roughness={0.95} />
          </mesh>
        </group>
        <group ref={front} position={[0.86, 0, 0.129]}>
          <mesh position={[-0.86, 0, 0]}>
            <boxGeometry args={[1.72, 2.52, 0.012]} />
            <meshStandardMaterial color={stock} roughness={0.55} />
          </mesh>
          {jacket && (
            <mesh position={[-0.86, -0.93, 0.016]}>
              <boxGeometry args={[1.735, 0.393, 0.009]} />
              <meshStandardMaterial map={jacket.band} roughness={0.72} />
            </mesh>
          )}
          <mesh position={[-0.86, 0, 0.007]} onAfterRender={ready}>
            <planeGeometry args={[width, height]} />
            <meshPhysicalMaterial
              map={texture}
              roughness={0.64}
              metalness={0}
              clearcoat={0.65}
              clearcoatRoughness={0.24}
            />
          </mesh>
        </group>
      </group>
    </>
  );
}
export async function mountCover(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  pose: CardPose,
  signal: AbortSignal,
  title?: string,
) {
  const context = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  if (!context) throw new Error("WebGL is unavailable");
  const root = createRoot(canvas),
    texture = new Texture(image);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  const host = canvas.parentElement ?? canvas;
  const size = () => ({ width: host.clientWidth, height: host.clientHeight, top: 0, left: 0 });
  let jacket: ReturnType<typeof printJacket> | null = null;
  const dispose = () => {
    observer.disconnect();
    root.unmount();
    texture.dispose();
    jacket?.band.dispose();
    jacket?.spine.dispose();
  };
  const observer = new ResizeObserver(() => {
    const { width, height } = size();
    store.getState().setSize(width, height);
  });
  signal.addEventListener("abort", dispose, { once: true });
  await root.configure({
    gl: { context, alpha: true, antialias: true },
    frameloop: "demand",
    dpr: [1, 1.5],
    size: size(),
    flat: true,
    camera: { position: [0, 0, 5.12], fov: 35 },
  });
  if (signal.aborted) return null;
  const css = getComputedStyle(canvas),
    pulp = css.getPropertyValue("--pulp").trim(),
    stock = css.getPropertyValue("--stock").trim() || pulp,
    ink = css.getPropertyValue("--ink").trim();
  jacket = title ? printJacket(title, ink, pulp, stock) : null;
  const store = root.render(
    <Cover
      ready={() => {
        canvas.dataset.ready = "true";
      }}
      texture={texture}
      pose={pose}
      stock={stock}
      pulp={pulp}
      jacket={jacket}
      ratio={image.naturalWidth / image.naturalHeight}
    />,
  );
  observer.observe(host);
  return () => {
    store.getState().invalidate();
  };
}
