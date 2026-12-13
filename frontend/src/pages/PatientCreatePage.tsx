import { Link, useNavigate } from "react-router-dom";
import { PatientForm } from "../components/PatientForm";
import { usePatientRegistration } from "../hooks/usePatientRegistration";
import { buildPatient, type PatientFormValues } from "../fhir/patientHelpers";

export function PatientCreatePage() {
  const navigate = useNavigate();
  const registration = usePatientRegistration();

  function handleSubmit(values: PatientFormValues) {
    registration.submitNew(buildPatient(values), () => navigate("/patients"));
  }

  return (
    <div className="page">
      <div className="page__header">
        <h1>患者登録</h1>
        <Link to="/patients" className="button">
          ← 一覧に戻る
        </Link>
      </div>
      <PatientForm
        onSubmit={handleSubmit}
        submitting={registration.isPending}
        submitError={registration.error}
        submitLabel="登録"
        autoNumber
        hideNumber={registration.receiptEnabled}
      />
      {registration.prompt}
    </div>
  );
}
