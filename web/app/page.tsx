import AccessGate from "@/components/access/AccessGate";
import IntakeFlow from "@/components/intake/IntakeFlow";

export default function Page() {
  return (
    <AccessGate>
      <IntakeFlow />
    </AccessGate>
  );
}
