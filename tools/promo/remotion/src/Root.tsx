import type React from 'react';
import { Composition } from 'remotion';
import { FPS, Film, totalOf } from './engine';
import { COZY, HYPE, HYPE3, HYPE4, HYPE5, HYPE5_EN, HYPE5_ENUI } from './films';

const endHype = { line: 'จัดบิลด์ แล้วไปลุยกัน!', cta: 'เล่นฟรีบนเว็บ', note: 'ไม่ต้องโหลด · มือถือและคอม' };
const endCozy = { line: 'มาสร้างเมืองด้วยกัน', cta: 'เล่นฟรีบนเว็บ', note: 'ไม่ต้องโหลด · มือถือและคอม' };

const end3 = { line: 'จัดบิลด์ แล้วปล่อยให้สู้!', cta: 'เล่นฟรีบนเว็บ', note: 'ไม่ต้องโหลด · มือถือและคอม' };
const hype3 = (p: { bgm?: boolean }) => <Film shots={HYPE3} music="battle.mp3" musicFrom={18.02} end={end3} bgm={p.bgm ?? true} />;
// the live prototype's address (README.md, docs/FACTS.md "Live prototype")
const end4 = { line: 'จัดทีมน่ารัก แล้วปล่อยให้สู้!', cta: 'เล่นฟรีบนเว็บ', note: '', url: 'mochi-list-production.up.railway.app' };
const hype4 = (p: { bgm?: boolean }) => <Film shots={HYPE4} music="battle.mp3" musicFrom={18.02} end={end4} bgm={p.bgm ?? true} />;
const hype5 = (p: { bgm?: boolean }) => <Film shots={HYPE5} music="battle.mp3" musicFrom={18.02} end={end4} bgm={p.bgm ?? true} />;
const endEn = { line: 'Build a cute team!', cta: 'Play free on the web', note: 'No download · phone and PC · link in the post', url: 'mochi-list-production.up.railway.app' };
const hype5en = (p: { bgm?: boolean }) => <Film shots={HYPE5_EN} music="battle.mp3" musicFrom={18.02} end={endEn} bgm={p.bgm ?? true} />;
const hype5enui = (p: { bgm?: boolean }) => <Film shots={HYPE5_ENUI} music="battle.mp3" musicFrom={18.02} end={endEn} bgm={p.bgm ?? true} />;
const hype = (p: { bgm?: boolean }) => <Film shots={HYPE} music="battle.mp3" musicFrom={18.02} end={endHype} bgm={p.bgm ?? true} />;
const cozy = (p: { bgm?: boolean }) => <Film shots={COZY} music="town.mp3" musicFrom={0.025} musicVol={0.9} end={endCozy} bgm={p.bgm ?? true} />;

export const Root: React.FC = () => (
  <>
    <Composition id="Hype916" component={hype} durationInFrames={totalOf(HYPE)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Hype45" component={hype} durationInFrames={totalOf(HYPE)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
    <Composition id="Hype3x916" component={hype3} durationInFrames={totalOf(HYPE3)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Hype3x45" component={hype3} durationInFrames={totalOf(HYPE3)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
    <Composition id="Hype4x916" component={hype4} durationInFrames={totalOf(HYPE4)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Hype4x45" component={hype4} durationInFrames={totalOf(HYPE4)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
    <Composition id="Hype5x916" component={hype5} durationInFrames={totalOf(HYPE5)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Hype5x45" component={hype5} durationInFrames={totalOf(HYPE5)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
    <Composition id="Hype5en916" component={hype5en} durationInFrames={totalOf(HYPE5_EN)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Hype5en45" component={hype5en} durationInFrames={totalOf(HYPE5_EN)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
    <Composition id="Hype5enui916" component={hype5enui} durationInFrames={totalOf(HYPE5_ENUI)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Hype5enui45" component={hype5enui} durationInFrames={totalOf(HYPE5_ENUI)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
    <Composition id="Cozy916" component={cozy} durationInFrames={totalOf(COZY)} fps={FPS} width={1080} height={1920} defaultProps={{ bgm: true }} />
    <Composition id="Cozy45" component={cozy} durationInFrames={totalOf(COZY)} fps={FPS} width={1080} height={1350} defaultProps={{ bgm: true }} />
  </>
);
