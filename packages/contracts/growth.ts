/** A missing total is unknown, never inferred by adding net changes. Repository order breaks timestamp ties. */
export function latestFollowers(snapshots: readonly {metricScope: string; followersTotal: number | null; recordedAt: string}[]): number | null {
  return [...snapshots].filter(s => s.metricScope === 'account' && s.followersTotal !== null)
    .sort((a,b) => b.recordedAt.localeCompare(a.recordedAt))[0]?.followersTotal ?? null;
}
export function growthFocus(total: number | null): string {
  if (total === null) return '粉丝量尚未录入：先记录真实粉丝量，暂按首个100粉丝目标规划内容。';
  if (total < 100) return `当前${total}粉丝，距离100粉丝还差${100-total}。优先吸引目标读者关注，形成持续阅读理由。`;
  return `当前${total}粉丝，已达到首个100粉丝目标。兼顾持续涨粉、读者留存和内容质量。`;
}
