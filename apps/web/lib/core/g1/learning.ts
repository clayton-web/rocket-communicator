/** Flag. Off unless the server sets CORE_G1_LEARNING=true. */
export function isG1LearningEnabled(): boolean {
  return process.env.CORE_G1_LEARNING === 'true';
}
