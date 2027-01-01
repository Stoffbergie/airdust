import { registerMailReader } from "./appModules.ts";
import { mailReader } from "./mail/mailReader.ts";

/**
 * Makes known what can be read of apps whose data is not all stored. The thread that searches runs
 * only this, as it needs nothing else of the apps.
 */
export function registerReaders(): void {
  registerMailReader(mailReader);
}
