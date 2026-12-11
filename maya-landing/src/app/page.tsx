import LandingPage from "../components/LandingPage";
import { getLandingPlans } from "../lib/plans";

export default async function Home() {
  const plans = await getLandingPlans();
  return <LandingPage plans={plans} />;
}
