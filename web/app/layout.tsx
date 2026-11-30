import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './clinic.css';

export const metadata: Metadata = {
  title: 'Spring PetClinic',
  description: 'Find owners, care for pets and manage clinic visits.',
  icons: { icon: '/images/favicon.png' },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
