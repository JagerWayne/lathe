// Named values derived from config, plus fixed properties of the 3D model.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const { machine, physics } = CONFIG;

// Fixed by the modelled geometry (not settings)
export const SPINDLE_Y = 12.0;            // Spindle center height (cm)
export const CHUCK_FACE_X = -9.5;         // Right face of faceplate/chuck where stock starts

export const SLICES = machine.mesh.slices;
export const SEGMENTS = SLICES - 1;
export const RADIAL_SEGS = machine.mesh.radialSegments;
export const CREASE_COS = Math.cos(THREE.MathUtils.degToRad(machine.mesh.creaseAngleDeg));
/** Segment count for a round machine part; nuts and other polygons (< 10) stay as they are. */
export const roundSegments = (n) => (n >= 10 ? n * CONFIG.view.detail.roundSegmentFactor : n);
export const MIN_CUT_RPM = physics.spindle.stoppedBelowRpm;

export const SADDLE_HALF_W = machine.carriage.saddleWidth / 2;
export const TOOLPOST_HALF_W = machine.carriage.toolpostWidth / 2;
export const CROSS_SLIDE_HALF_W = machine.carriage.crossSlideWidth / 2;
