const ORGANISATION_SEPARATOR = " · ";

/** Name of the team a channel is in, without the organisation Teams puts before it. */
export function readTeamName(source: string, workspaceName: string): string {
  const separatorAt = workspaceName.indexOf(ORGANISATION_SEPARATOR);
  if (source !== "teams" || separatorAt < 0) return workspaceName;
  return workspaceName.slice(separatorAt + ORGANISATION_SEPARATOR.length);
}
