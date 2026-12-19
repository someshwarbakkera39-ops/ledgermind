import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ArrowRight, ChevronDown, ChevronUp, List, Network, RotateCcw } from 'lucide-react';
import { api } from '../services/api';

interface GraphNode {
  id: string;
  type: 'vendor' | 'invoice' | 'anomaly';
  label: string;
  subtitle: string;
  risk_level: string;
  total_spend?: number;
  verdict?: string;
  vendor_id?: string;
  invoice_id?: string;
  x: number;
  y: number;
  z: number;
}

interface GraphEdge {
  source: string;
  target: string;
  suspicious: boolean;
  label: string;
}

interface VendorNetwork3DViewProps {
  onOpenInvoice: (invoiceId: string) => void;
}

export function VendorNetwork3DView({ onOpenInvoice }: VendorNetwork3DViewProps) {
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; edges: GraphEdge[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [filterSuspicious, setFilterSuspicious] = useState(false);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const resetCameraRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setError(null);
    api
      .getNetworkGraph()
      .then(setGraph)
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to load 3D network graph');
      });
  }, []);

  useEffect(() => {
    if (viewMode !== '3d' || !graph || !canvasMountRef.current) return;

    const container = canvasMountRef.current;
    const width = container.clientWidth || 900;
    const height = container.clientHeight || 560;

    // Software WebGL guard
    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const renderer = new THREE.WebGLRenderer({ antialias: !isSoftwareGl, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070d1a);
    scene.fog = new THREE.FogExp2(0x070d1a, 0.032);

    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 150);
    camera.position.set(0, 7.5, 14.5);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 4;
    controls.maxDistance = 30;
    controls.target.set(0, 0.5, 0);

    // 3-point + hemisphere studio rig
    scene.add(new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.7));
    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.8);
    keyLight.position.set(8, 12, 8);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x2dd4bf, 1.1);
    rimLight.position.set(-10, 6, -8);
    scene.add(rimLight);

    // Subtle reference grid
    const grid = new THREE.GridHelper(24, 24, 0x1e293b, 0x111827);
    grid.position.y = -2.2;
    scene.add(grid);

    const visibleNodes = filterSuspicious
      ? graph.nodes.filter((n) => n.type === 'vendor' || n.risk_level === 'HIGH' || n.type === 'anomaly')
      : graph.nodes;
    const nodeMap = new Map(visibleNodes.map((n) => [n.id, n]));

    const clickables: THREE.Object3D[] = [];
    const nodeMeshes = new Map<string, THREE.Group>();

    // Geometries & PBR Materials
    const vendorGeo = new THREE.OctahedronGeometry(0.55, 1);
    const ringGeo = new THREE.TorusGeometry(0.75, 0.04, 12, 32);
    const invGeo = new THREE.BoxGeometry(0.52, 0.52, 0.52);
    const anomGeo = new THREE.ConeGeometry(0.28, 0.56, 6);

    const disposables: Array<{ dispose: () => void }> = [vendorGeo, ringGeo, invGeo, anomGeo];

    visibleNodes.forEach((node) => {
      const grp = new THREE.Group();
      grp.position.set(node.x, node.y, node.z);

      let colorHex = 0x0e7490;
      if (node.type === 'vendor') colorHex = node.risk_level === 'HIGH' ? 0xef4444 : 0x0ea5e9;
      if (node.type === 'invoice') colorHex = node.risk_level === 'HIGH' ? 0xef4444 : node.risk_level === 'MEDIUM' ? 0xf59e0b : 0x10b981;
      if (node.type === 'anomaly') colorHex = 0xf43f5e;

      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        metalness: node.type === 'vendor' ? 0.65 : 0.25,
        roughness: node.type === 'vendor' ? 0.25 : 0.45,
        emissive: new THREE.Color(colorHex),
        emissiveIntensity: 0.15,
      });
      disposables.push(mat);

      const coreMesh = new THREE.Mesh(
        node.type === 'vendor' ? vendorGeo : node.type === 'invoice' ? invGeo : anomGeo,
        mat
      );
      coreMesh.userData = { node };
      grp.add(coreMesh);
      clickables.push(coreMesh);

      if (node.type === 'vendor') {
        const ringMat = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          metalness: 0.85,
          roughness: 0.2,
        });
        disposables.push(ringMat);
        const ring = new THREE.Mesh(ringGeo, ringMat);
        ring.rotation.x = Math.PI / 2;
        grp.add(ring);
      }

      scene.add(grp);
      nodeMeshes.set(node.id, grp);
    });

    // Connections
    graph.edges.forEach((edge) => {
      const src = nodeMap.get(edge.source);
      const tgt = nodeMap.get(edge.target);
      if (!src || !tgt) return;

      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(src.x, src.y, src.z),
        new THREE.Vector3(tgt.x, tgt.y, tgt.z),
      ]);
      const lineMat = new THREE.LineBasicMaterial({
        color: edge.suspicious ? 0xef4444 : 0x334155,
        transparent: true,
        opacity: edge.suspicious ? 0.85 : 0.45,
      });
      disposables.push(lineGeo, lineMat);
      scene.add(new THREE.Line(lineGeo, lineMat));
    });

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // On-demand render + smooth camera transition
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let targetCamGoal: THREE.Vector3 | null = null;
    let targetLookGoal: THREE.Vector3 | null = null;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        let animating = false;

        if (targetCamGoal && targetLookGoal) {
          camera.position.lerp(targetCamGoal, 0.12);
          controls.target.lerp(targetLookGoal, 0.12);
          if (camera.position.distanceTo(targetCamGoal) > 0.08) {
            animating = true;
          } else {
            targetCamGoal = null;
            targetLookGoal = null;
          }
        }

        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty || animating) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    controls.addEventListener('change', requestRender);
    controls.addEventListener('start', () => {
      targetCamGoal = null;
      targetLookGoal = null;
    });

    resetCameraRef.current = () => {
      targetCamGoal = new THREE.Vector3(0, 7.5, 14.5);
      targetLookGoal = new THREE.Vector3(0, 0.5, 0);
      setSelectedNode(null);
      requestRender();
    };

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();

    const handlePointerDown = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickables, false);
      if (hits.length > 0) {
        const picked = hits[0].object.userData.node as GraphNode;
        setSelectedNode(picked);
        targetLookGoal = new THREE.Vector3(picked.x, picked.y, picked.z);
        targetCamGoal = new THREE.Vector3(picked.x + 3.2, picked.y + 2.4, picked.z + 4.8);
        requestRender();
      }
    };
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || 900;
      const h = container.clientHeight || 560;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    window.addEventListener('resize', handleResize);

    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      controls.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    };
  }, [viewMode, graph, filterSuspicious]);

  return (
    <div className="space-y-4">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800/80 dark:bg-[#0F172A]">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Vendor Intelligence Relationship Network
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Interactive 3D graph of vendors, invoices, and flagged anomalies · Drag to orbit, scroll to zoom, click any node to inspect
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setViewMode('3d')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
              viewMode === '3d'
                ? 'bg-slate-900 text-white dark:bg-teal-600'
                : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <Network className="h-3.5 w-3.5" /> 3D Scene
          </button>
          <button
            type="button"
            onClick={() => setViewMode('2d')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
              viewMode === '2d'
                ? 'bg-slate-900 text-white dark:bg-teal-600'
                : 'border border-slate-200 text-slate-600 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <List className="h-3.5 w-3.5" /> 2D List Fallback
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-red-200 bg-white p-6 text-xs text-red-700 dark:border-red-900/70 dark:bg-[#0F172A] dark:text-red-400">
          <div className="font-semibold mb-1">Unable to load Vendor Network</div>
          <p>{error}</p>
        </div>
      ) : viewMode === '3d' ? (
        <div className="relative h-[560px] w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
          {/* Isolated WebGL mount */}
          <div ref={canvasMountRef} className="h-full w-full" />

          {/* Minimal Top-Left Legend */}
          <div className="pointer-events-none absolute left-4 top-4 rounded-lg border border-slate-800 bg-slate-900/90 px-3 py-2 text-[11px] text-slate-200">
            <div className="font-semibold text-white mb-1">Node Legend</div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sky-400">Octahedron: Vendor</span>
              <span className="text-emerald-400">Cube: Invoice</span>
              <span className="text-rose-400">Cone: Anomaly Flag</span>
            </div>
          </div>

          {/* Selected Node Detail Bar (Bottom Dock integrated cleanly) */}
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 w-[min(900px,94%)] flex flex-col items-center">
            <button
              type="button"
              onClick={() => setDockCollapsed((c) => !c)}
              className="mb-1.5 inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-3 py-1 text-[11px] font-medium text-slate-300 hover:text-white"
            >
              {dockCollapsed ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              {dockCollapsed ? 'Show Controls' : 'Hide Controls'}
            </button>

            {!dockCollapsed && (
              <div className="w-full flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-3 text-xs text-slate-200">
                <div className="min-w-0 flex-1">
                  {selectedNode ? (
                    <div>
                      <div className="font-semibold text-white">
                        [{selectedNode.type.toUpperCase()}] {selectedNode.label}
                      </div>
                      <div className="text-slate-400 truncate">{selectedNode.subtitle}</div>
                    </div>
                  ) : (
                    <div className="text-slate-400">Click any 3D node to inspect vendor or invoice details</div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {selectedNode && (selectedNode.type === 'invoice' || selectedNode.invoice_id) && (
                    <button
                      type="button"
                      onClick={() => onOpenInvoice(selectedNode.invoice_id || selectedNode.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-500"
                    >
                      Inspect Invoice <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFilterSuspicious((f) => !f)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      filterSuspicious
                        ? 'border-red-500 bg-red-950/60 text-red-300'
                        : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {filterSuspicious ? 'Showing High-Risk Only' : 'Highlight Suspicious'}
                  </button>
                  <button
                    type="button"
                    onClick={() => resetCameraRef.current?.()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reset View
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Accessible 2D List Fallback */
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800/80 dark:bg-[#0F172A]">
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {(graph?.nodes || []).map((n) => (
              <div key={n.id} className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <span className="font-mono uppercase text-slate-500 mr-2">[{n.type}]</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{n.label}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span className="text-slate-500">{n.subtitle}</span>
                </div>
                {(n.type === 'invoice' || n.invoice_id) && (
                  <button
                    type="button"
                    onClick={() => onOpenInvoice(n.invoice_id || n.id)}
                    className="font-medium text-teal-700 hover:underline dark:text-teal-400"
                  >
                    Inspect Invoice
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
