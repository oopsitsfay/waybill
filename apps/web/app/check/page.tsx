import CheckFile from "@/components/CheckFile";

export const metadata = { title: "Check an invoice" };

export default function CheckPage() {
  return (
    <CheckFile>
      <h1>Check the seal</h1>
      <p>Got an invoice as a file? Open it here before you pay. The file stays on your device.</p>
    </CheckFile>
  );
}
