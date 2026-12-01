import { Search } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

export function DiscoverySearch({ initial = '', section = 'posts' }: { initial?: string; section?: string }) {
  const navigate = useNavigate();
  return (
    <form role="search" className="relative" onSubmit={event => {
      event.preventDefault();
      const query = String(new FormData(event.currentTarget).get('q') ?? '').trim();
      const params = new URLSearchParams();
      if (query) params.set('q', query);
      if (section !== 'posts') params.set('view', section);
      navigate({ pathname: '/social/explore', search: params.toString() });
    }}>
      <input type="search" name="q" aria-label="Search recent activity" placeholder="Search recent activity" autoComplete="off"
        maxLength={160} defaultValue={initial} className="h-11 w-full rounded-full border border-transparent bg-muted ps-11 pe-4 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:bg-background" />
      <button type="submit" aria-label="Search" className="absolute inset-y-0 start-0 grid w-11 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-ring">
        <Search aria-hidden="true" className="size-4" />
      </button>
    </form>
  );
}

export function TopicLinks({ topics }: { topics: string[] }) {
  return <ul className="flex flex-wrap gap-2">
    {topics.map(topic => <li key={topic} className="max-w-full">
      <Link to={`/social/explore?q=${encodeURIComponent('#' + topic)}`}
        className="block max-w-full truncate rounded-full bg-muted px-3 py-1.5 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring motion-safe:transition-colors">
        <bdi>#{topic}</bdi>
      </Link>
    </li>)}
  </ul>;
}
