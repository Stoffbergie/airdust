/** The name to call a person by, also when it is written as `Mokoena, Thabo` or is an address. */
export function readFirstName(fullName: string): string {
  const [lastName = "", firstNames = lastName] = fullName.split(",");
  return firstNames.trim().split(/[\s@]/)[0] ?? fullName;
}
