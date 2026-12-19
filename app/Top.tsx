import Link from 'next/link';

type Props = {
  title: string;
  signOut?: boolean;
  action?: { href: string; label: string };
};

export default function Top({ title, signOut = false, action }: Props) {
  return (
    <header className="top">
      <div>
        <p className="brand">number hub</p>
        <h1 className="title">{title}</h1>
      </div>
      {action && (
        <Link href={action.href} className="chip">
          {action.label}
        </Link>
      )}
      {signOut && (
        <form action="/auth/signout" method="post">
          <button className="link">Sign out</button>
        </form>
      )}
    </header>
  );
}
