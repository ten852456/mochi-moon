import type React from 'react';
import { Composition } from 'remotion';
import { FPS, Film, totalOf } from './engine';
import { COZY, HYPE, HYPE3 } from './films';

const endHype = { line: 'จัดบิลด์ แล้วไปลุยกัน!', cta: 'เล่นฟรีบนเว็บ', note: 'ไม่ต้องโหลด · มือถือและคอม' };
const endCozy = { line: 'มาสร้างเมืองด้วยกัน', cta: 'เล่นฟรีบนเว็บ', note: 'ไม่ต้องโหลด · มือถือและคอม' };

const end3 = { line: 'จัดบิลด์ แล้วปล่อยให้สู้!', cta: 'เล่นฟรีบนเว็บ', note: 'ไม่ต้องโหลด · มือถือและคอม' };
const hype3 = (p: { bgm?: boolean }) => <Film shots={HYPE3} music="battle.mp3" musicFrom={18.02} end={end3} bgm={p.bgm ?? true} />;
const hype = (p: { bgm?: boolean }) => <Film shots={HYPE} music="battle.mp3" musicFrom={18.02} end={endHype} bgm={p.bgm ?? true} />;
const cozy = (p: { bgm?: boolean }) => <Film shots={COZY} music="town.mp3" musicFrom={0.025} musicVol={0.9} end={endCozy} bgm={p.bgm ?? true} />;

export const Root: React.FC = () => (
  <>
    <Composition id="Hype916" component={hype} durationInFrames={totalOf(HYPE)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Hype45" component={hype} durationInFrames={totalOf(HYPE)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
    <Composition id="Hype3x916" component={hype3} durationInFrames={totalOf(HYPE3)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Hype3x45" component={hype3} durationInFrames={totalOf(HYPE3)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
    <Composition id="Cozy916" component={cozy} durationInFrames={totalOf(COZY)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Cozy45" component={cozy} durationInFrames={totalOf(COZY)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
  </>
);
