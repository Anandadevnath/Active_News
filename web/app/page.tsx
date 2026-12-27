import { Feed } from "@/components/feed/Feed";
import { firstStories } from "@/lib/firstStories";

export default async function Home() {
  return <Feed first={await firstStories()} />;
}
