import { toast } from "@ui-sdk/react/toast";

/** Copies the address of a page or a person, and says so when that fails. */
export async function copyLink(link: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(link);
  } catch {
    toast("The link could not be copied");
  }
}
