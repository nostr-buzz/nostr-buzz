import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { Skeleton } from '@/components/ui/skeleton';
import { t } from '@/lib/i18n';
import type { ModelFormat } from '@/lib/media/verifiedFile';

async function read(file: Blob, format: ModelFormat): Promise<THREE.Object3D> {
  const plain = () => new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.65, metalness: 0.05, side: THREE.DoubleSide });
  if (format === 'glb') {
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    // A file may name others by address: it gets none of them.
    const manager = new THREE.LoadingManager();
    manager.setURLModifier((url) => /^(?:blob|data):/.test(url) ? url : 'data:,');
    return (await new GLTFLoader(manager).parseAsync(await file.arrayBuffer(), '')).scene;
  }
  if (format === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    const mesh = new THREE.Mesh(new STLLoader().parse(await file.arrayBuffer()), plain());
    // Printers count up as Z.
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  }
  const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
  const group = new OBJLoader().parse(await file.text());
  group.traverse((part) => { if (part instanceof THREE.Mesh) part.material = plain(); });
  return group;
}

/** A 3D model to turn with a finger or the mouse. */
export function ModelView({ file, format, name }: { file: Blob; format: ModelFormat; name: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    const host = box.current;
    if (!host) return;
    let stopped = false;
    let clean = () => {};
    void (async () => {
      const model = await read(file, format);
      if (stopped) return;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 100);
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a66, 2.2));
      const sun = new THREE.DirectionalLight(0xffffff, 2.4);
      sun.position.set(2, 3, 4);
      scene.add(sun);
      // Every model fills the same space, whatever its own measure.
      const bounds = new THREE.Box3().setFromObject(model);
      const size = bounds.getSize(new THREE.Vector3()).length();
      if (!Number.isFinite(size) || size <= 0) { renderer.dispose(); throw new Error('Empty model'); }
      const centre = new THREE.Group();
      model.position.sub(bounds.getCenter(new THREE.Vector3()));
      centre.add(model);
      centre.scale.setScalar(2 / size);
      scene.add(centre);
      camera.position.set(1.4, 1, 2.6);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.enablePan = false;
      controls.minDistance = 0.8;
      controls.maxDistance = 8;
      controls.autoRotate = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      controls.addEventListener('start', () => { controls.autoRotate = false; });
      const fit = () => {
        const { clientWidth: width, clientHeight: height } = host;
        if (!width || !height) return;
        renderer.setSize(width, height);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      };
      const watch = new ResizeObserver(fit);
      watch.observe(host);
      renderer.domElement.setAttribute('aria-hidden', 'true');
      host.append(renderer.domElement);
      fit();
      renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
      setState('ready');
      clean = () => {
        renderer.setAnimationLoop(null);
        watch.disconnect();
        controls.dispose();
        scene.traverse((part) => {
          if (!(part instanceof THREE.Mesh)) return;
          part.geometry.dispose();
          for (const material of [part.material].flat() as THREE.Material[]) {
            for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
            material.dispose();
          }
        });
        renderer.dispose();
        renderer.domElement.remove();
      };
    })().catch(() => { if (!stopped) setState('failed'); });
    return () => { stopped = true; clean(); };
  }, [file, format]);
  return (
    <div ref={box} role="img" aria-label={name} className="relative min-h-0 flex-1 touch-none overflow-hidden">
      {state === 'loading' && <Skeleton className="absolute inset-4" />}
      {state === 'failed' && <p className="p-8 text-center text-muted-foreground">{t('Could not open this file.')}</p>}
    </div>
  );
}
