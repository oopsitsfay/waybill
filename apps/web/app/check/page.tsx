import CheckFile from "@/components/CheckFile";

export default function CheckPage() {
  return (
    <div className="narrow">
      <h1>Check an invoice</h1>
      <p>Got an invoice as a file? Open it here before you pay. The file stays on your device.</p>
      <CheckFile />
    </div>
  );
}
