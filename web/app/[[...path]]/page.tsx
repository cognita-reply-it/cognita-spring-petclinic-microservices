import Clinic from '../../components/Clinic';

export default async function Page({ params }: { params: Promise<{ path?: string[] }> }) {
  const { path = [] } = await params;
  return <Clinic initialPath={'/' + path.join('/')} />;
}
