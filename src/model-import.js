// Pure validation and geometry sampling helpers for user-supplied 3D models.
// Keep parsing in render.js; these functions make the limits testable in Node.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';

export const MAX_MODEL_BYTES = 50 * 1024 * 1024;
export const MAX_MODEL_VERTICES = 250_000;
const SUPPORTED_MODEL_EXTENSIONS = new Set(['obj', 'ply', 'glb', 'gltf']);

export function getModelExtension(fileName = '') {
    const dot = fileName.lastIndexOf('.');
    return dot < 0 ? '' : fileName.slice(dot + 1).toLowerCase();
}

export function validateModelFile(file) {
    if (!file || typeof file.name !== 'string') return 'INVALID MODEL FILE';
    const extension = getModelExtension(file.name);
    if (!SUPPORTED_MODEL_EXTENSIONS.has(extension)) return 'UNSUPPORTED MODEL FORMAT';
    if (!Number.isFinite(file.size) || file.size <= 0) return 'MODEL FILE IS EMPTY';
    if (file.size > MAX_MODEL_BYTES) return 'MODEL FILE TOO LARGE (50 MB MAX)';
    return null;
}

export async function parseModelFile(file) {
    const error = validateModelFile(file);
    if (error) throw new Error(error);

    const extension = getModelExtension(file.name);
    if (extension === 'obj') return new OBJLoader().parse(await file.text());

    if (extension === 'ply') {
        const geometry = new PLYLoader().parse(await file.arrayBuffer());
        return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
    }

    const data = extension === 'gltf' ? await file.text() : await file.arrayBuffer();
    if (extension === 'gltf' && hasExternalGltfResources(data)) {
        throw new Error('GLTF MUST EMBED ITS ASSETS; USE GLB OR DATA URIS');
    }
    return new Promise((resolve, reject) => {
        new GLTFLoader().parse(data, '', gltf => resolve(gltf.scene), reject);
    });
}

// External .gltf sidecars are not part of the selected File. Data URIs are
// self-contained and safe to parse without fetching arbitrary network URLs.
export function hasExternalGltfResources(jsonText) {
    let document;
    try {
        document = JSON.parse(jsonText);
    } catch {
        return true;
    }
    if (!document || typeof document !== 'object' || Array.isArray(document)) return true;
    const resources = [
        ...(Array.isArray(document.buffers) ? document.buffers : []),
        ...(Array.isArray(document.images) ? document.images : [])
    ];
    return resources.some(resource => resource && typeof resource.uri === 'string'
        && !resource.uri.startsWith('data:'));
}

function transformPosition(x, y, z, elements) {
    if (!elements || elements.length < 16) return [x, y, z];
    const w = 1 / (elements[3] * x + elements[7] * y + elements[11] * z + elements[15] || 1);
    return [
        (elements[0] * x + elements[4] * y + elements[8] * z + elements[12]) * w,
        (elements[1] * x + elements[5] * y + elements[9] * z + elements[13]) * w,
        (elements[2] * x + elements[6] * y + elements[10] * z + elements[14]) * w
    ];
}

// Accepts meshes with geometry.attributes.position and matrixWorld.elements.
// Samples across all meshes, applies world transforms and rejects non-finite
// vertices. Output is bounded before it reaches the particle offset pipeline.
export function sampleModelPositions(meshes, maxVertices = MAX_MODEL_VERTICES) {
    const valid = meshes.filter(mesh => mesh?.geometry?.attributes?.position
        && Number.isFinite(mesh.geometry.attributes.position.count)
        && mesh.geometry.attributes.position.count > 0);
    const total = valid.reduce((sum, mesh) => sum + mesh.geometry.attributes.position.count, 0);
    if (!total) throw new Error('NO GEOMETRY IN MODEL');

    const requestedLimit = Number.isFinite(maxVertices) ? Math.floor(maxVertices) : MAX_MODEL_VERTICES;
    const limit = Math.min(MAX_MODEL_VERTICES, Math.max(1, requestedLimit));
    const stride = Math.max(1, Math.ceil(total / limit));
    const sampled = new Float32Array(Math.ceil(total / stride) * 3);
    let sampledCount = 0;
    let globalIndex = 0;
    for (const mesh of valid) {
        const attribute = mesh.geometry.attributes.position;
        const elements = mesh.matrixWorld?.elements;
        for (let i = 0; i < attribute.count; i++, globalIndex++) {
            if (globalIndex % stride !== 0) continue;
            const point = transformPosition(attribute.getX(i), attribute.getY(i), attribute.getZ(i), elements);
            if (point.every(value => Number.isFinite(value) && Math.abs(value) <= 3.402823466e38)) {
                const offset = sampledCount * 3;
                sampled[offset] = point[0];
                sampled[offset + 1] = point[1];
                sampled[offset + 2] = point[2];
                if (Number.isFinite(sampled[offset]) && Number.isFinite(sampled[offset + 1])
                    && Number.isFinite(sampled[offset + 2])) sampledCount++;
            }
        }
    }
    if (!sampledCount) throw new Error('MODEL HAS NO FINITE VERTICES');
    return sampled.slice(0, sampledCount * 3);
}
