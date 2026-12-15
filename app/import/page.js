// Importing from your calendar is automatic now (it runs when FIVES opens), so this page just sends you to Today.
import { redirect } from "next/navigation";

export default function ImportRedirect() {
  redirect("/");
}
