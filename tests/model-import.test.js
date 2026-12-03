import { describe, expect, it } from 'vitest';
import { buildGlbBuffer } from '../src/exporters.js';
import {
    MAX_MODEL_BYTES,
    MAX_MODEL_VERTICES,
    getModelExtension,
    hasExternalGltfResources,
    parseModelFile,
    sampleModelPositions,
    validateModelFile
} from '../src/model-import.js';

function mesh(points, elements) {
    return {
        geometry: {
            attributes: {
                position: {
                    count: points.length,
                    getX: i => points[i][0],
                    getY: i => points[i][1],
                    getZ: i => points[i][2]
                }
            }
        },
        matrixWorld: elements ? { elements } : undefined
    };
}

describe('model import guards', () => {
    it('recognizes extensions case-insensitively', () => {
        expect(getModelExtension('Shape.OBJ')).toBe('obj');
        expect(getModelExtension('shape')).toBe('');
    });

    it('accepts supported, bounded files and rejects unsupported or oversized files', () => {
        expect(validateModelFile({ name: 'shape.glb', size: 12 })).toBeNull();
        expect(validateModelFile({ name: 'shape.fbx', size: 12 })).toBe('UNSUPPORTED MODEL FORMAT');
        expect(validateModelFile({ name: 'shape.obj', size: MAX_MODEL_BYTES + 1 }))
            .toBe('MODEL FILE TOO LARGE (50 MB MAX)');
        expect(validateModelFile({ name: 'empty.ply', size: 0 })).toBe('MODEL FILE IS EMPTY');
    });

    it('rejects external glTF sidecars but allows embedded resources', () => {
        expect(hasExternalGltfResources('{"buffers":[{"uri":"mesh.bin"}]}')).toBe(true);
        expect(hasExternalGltfResources('{"images":[{"uri":"https://example.test/a.png"}]}')).toBe(true);
        expect(hasExternalGltfResources('{"buffers":[{"uri":"data:application/octet-stream;base64,AA=="}]}'))
            .toBe(false);
        expect(hasExternalGltfResources('{')).toBe(true);
        expect(hasExternalGltfResources('null')).toBe(true);
    });
});

describe('sampleModelPositions', () => {
    it('applies world transforms and combines all meshes', () => {
        const translation = [
            1, 0, 0, 0,
            0, 1, 0, 0,
            0, 0, 1, 0,
            10, 20, 30, 1
        ];
        const result = sampleModelPositions([
            mesh([[1, 2, 3]], translation),
            mesh([[-1, 0, 1]])
        ]);
        expect(Array.from(result)).toEqual([11, 22, 33, -1, 0, 1]);
    });

    it('bounds output vertex count for large meshes', () => {
        const points = Array.from({ length: MAX_MODEL_VERTICES + 10 }, (_, i) => [i, i, i]);
        const result = sampleModelPositions([mesh(points)]);
        expect(result.length / 3).toBeLessThanOrEqual(MAX_MODEL_VERTICES);
        expect(sampleModelPositions([mesh(points)], Infinity).length / 3)
            .toBeLessThanOrEqual(MAX_MODEL_VERTICES);
    });

    it('rejects empty geometry and ignores non-finite positions', () => {
        expect(() => sampleModelPositions([])).toThrow('NO GEOMETRY IN MODEL');
        expect(() => sampleModelPositions([mesh([[NaN, 0, 0]])])).toThrow('MODEL HAS NO FINITE VERTICES');
    });
});

describe('parseModelFile', () => {
    it('parses OBJ geometry', async () => {
        const text = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';
        const root = await parseModelFile({
            name: 'triangle.obj', size: text.length, text: async () => text
        });
        let foundMesh = false;
        root.traverse(object => { if (object.isMesh && object.geometry.attributes.position.count === 3) foundMesh = true; });
        expect(foundMesh).toBe(true);
    });

    it('parses ASCII PLY geometry', async () => {
        const text = [
            'ply', 'format ascii 1.0', 'element vertex 3',
            'property float x', 'property float y', 'property float z',
            'element face 1', 'property list uchar int vertex_indices',
            'end_header', '0 0 0', '1 0 0', '0 1 0', '3 0 1 2', ''
        ].join('\n');
        const bytes = new TextEncoder().encode(text);
        const root = await parseModelFile({
            name: 'triangle.ply', size: bytes.byteLength, arrayBuffer: async () => bytes.buffer
        });
        expect(root.geometry.attributes.position.count).toBe(3);
        root.geometry.dispose();
        root.material.dispose();
    });

    it('parses a self-contained GLB export', async () => {
        const buffer = buildGlbBuffer(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3);
        const root = await parseModelFile({
            name: 'triangle.glb', size: buffer.byteLength, arrayBuffer: async () => buffer
        });
        let count = 0;
        root.traverse(object => {
            if (object.isMesh) count += object.geometry.attributes.position.count;
        });
        expect(count).toBe(3);
        root.traverse(object => {
            object.geometry?.dispose();
            object.material?.dispose();
        });
    });

    it('rejects glTF external resources before any network load', async () => {
        const text = '{"asset":{"version":"2.0"},"buffers":[{"uri":"https://example.invalid/mesh.bin"}]}';
        await expect(parseModelFile({
            name: 'scene.gltf', size: text.length, text: async () => text
        })).rejects.toThrow('GLTF MUST EMBED ITS ASSETS');
    });
});
