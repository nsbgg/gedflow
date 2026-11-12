import { Blobatar } from "@blobatar/react";

type AccountAvatarUser = {
  id: string;
  name: string;
  image?: string | null;
};

type AccountAvatarProps = {
  user: AccountAvatarUser;
  className?: string;
  size?: number;
  alt?: string;
};

export function AccountAvatar({ user, className, size = 48, alt = "" }: AccountAvatarProps) {
  if (user.image) {
    return <img className={className} src={user.image} width={size} height={size} alt={alt} />;
  }

  return <Blobatar className={className} name={user.id} size={size} alt={alt} title={alt || undefined} />;
}
